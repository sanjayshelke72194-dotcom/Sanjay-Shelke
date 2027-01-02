import base64
from io import BytesIO
import json
import os
import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import List, Optional

from PIL import Image, ImageOps, UnidentifiedImageError

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import func, inspect, text
from sqlalchemy.orm import Session, joinedload

from auth import authenticate_owner, create_access_token, require_owner
from database import DB_BACKEND, Base, SessionLocal, engine, get_db
from models import Bill, BillPayment, LensType, Order, Prescription, Product, ProductReview, PromoPoster, Settings
from schemas import (
    BillCreate,
    BillOut,
    BillPaymentCreate,
    BillUpdate,
    LensTypeCreate,
    LensTypeOut,
    LensTypeUpdate,
    LoginRequest,
    LoginResponse,
    OrderCreate,
    OrderCouponValidateRequest,
    OrderOut,
    OrderStatusUpdate,
    OrderTrackItem,
    OrderTrackOut,
    OrderUpdate,
    ProductCreate,
    ProductOut,
    ProductReviewCreate,
    ProductReviewOut,
    ProductReviewsResponse,
    ProductUpdate,
    PromoPosterOut,
    PromoPosterUpdate,
    SettingsOut,
    SettingsUpdate,
)
from seed import DEFAULT_SETTINGS, seed_database
from whatsapp_service import (
    WhatsAppAPIError,
    WhatsAppNotConfiguredError,
    build_order_caption,
    send_bill_pdf_via_whatsapp,
    send_pdf_via_whatsapp,
)

STORE_INFO = {
    "name": "LENSCARE Optical",
    "address": "Lenscare, Near Chintamani Hospital, Balikashram Road, Ahilyanagar - 414001",
}

UPLOADS_DIR = Path(__file__).resolve().parent / "uploads"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB raw upload limit
MAX_PRODUCT_IMAGES = 5
PRODUCT_IMAGE_MAX_DIM = 1000
PRODUCT_IMAGE_QUALITY = 80


def _ensure_product_images_column() -> None:
    """Safely migrate existing products table for persistent DB-backed images."""
    insp = inspect(engine)
    if "products" not in insp.get_table_names():
        return
    columns = {c["name"]: c for c in insp.get_columns("products")}
    with engine.begin() as conn:
        if "images" not in columns:
            conn.execute(text("ALTER TABLE products ADD COLUMN images TEXT DEFAULT '[]'"))
        # Upgrade products.image_url from VARCHAR(500) -> TEXT on PostgreSQL so data URIs fit
        if engine.dialect.name == "postgresql" and "image_url" in columns:
            col_type = str(columns["image_url"]["type"]).upper()
            if "TEXT" not in col_type:
                conn.execute(text("ALTER TABLE products ALTER COLUMN image_url TYPE TEXT"))


def _backfill_product_images(db: Session) -> None:
    products = db.query(Product).all()
    changed = False
    for p in products:
        try:
            current = json.loads(p.images or "[]")
            if not isinstance(current, list):
                current = []
        except (json.JSONDecodeError, TypeError):
            current = []
        if not current and p.image_url:
            p.images = json.dumps([p.image_url])
            changed = True
        elif current and not p.image_url:
            p.image_url = current[0]
            changed = True
    if changed:
        db.commit()


def _normalize_images_list(images: Optional[list[str]], fallback_url: Optional[str] = None) -> list[str]:
    result: list[str] = []
    if images is not None:
        for raw in images:
            url = str(raw or "").strip()
            if url and url not in result:
                result.append(url)
    elif fallback_url and fallback_url.strip():
        result.append(fallback_url.strip())

    if len(result) > MAX_PRODUCT_IMAGES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A product can have at most {MAX_PRODUCT_IMAGES} images.",
        )
    return result


def _compress_image_to_data_url(
    data: bytes,
    original_name: str,
    max_dim: int = PRODUCT_IMAGE_MAX_DIM,
    quality: int = PRODUCT_IMAGE_QUALITY,
) -> tuple[str, str, int]:
    """Resize and compress an image to a lightweight persistent WebP data URI."""
    try:
        with Image.open(BytesIO(data)) as raw_img:
            img = ImageOps.exif_transpose(raw_img)
            # Preserve alpha channel for transparent PNG/WebP; flatten everything else to RGB
            has_alpha = img.mode in ("RGBA", "LA") or (
                img.mode == "P" and "transparency" in img.info
            )
            img = img.convert("RGBA" if has_alpha else "RGB")

            if img.width > max_dim or img.height > max_dim:
                img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)

            buf = BytesIO()
            try:
                img.save(buf, format="WEBP", quality=quality, method=6)
                mime = "image/webp"
                ext = ".webp"
            except Exception:
                # Fallback to JPEG if WebP encoding is unavailable in any environment
                buf = BytesIO()
                if img.mode == "RGBA":
                    bg = Image.new("RGB", img.size, (255, 255, 255))
                    bg.paste(img, mask=img.split()[-1])
                    img = bg
                elif img.mode != "RGB":
                    img = img.convert("RGB")
                img.save(buf, format="JPEG", quality=quality, optimize=True)
                mime = "image/jpeg"
                ext = ".jpg"

            out_bytes = buf.getvalue()
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File '{original_name}' is not a valid image.",
        ) from exc

    b64 = base64.b64encode(out_bytes).decode("ascii")
    return f"{uuid.uuid4().hex}{ext}", f"data:{mime};base64,{b64}", len(out_bytes)


async def _encode_product_image(file: UploadFile) -> tuple[str, str, int]:
    original_name = Path(file.filename or "").name
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported image format '{ext or original_name}'. Allowed: JPG, JPEG, PNG, WEBP, GIF.",
        )

    content_type = (file.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File '{original_name}' must be an image.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Image file '{original_name}' is empty.",
        )
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Image '{original_name}' exceeds 5 MB limit.",
        )

    return _compress_image_to_data_url(data, original_name)


def _ensure_settings_starting_price_column() -> None:
    """Safely migrate existing settings table to include `starting_price`."""
    insp = inspect(engine)
    if "settings" not in insp.get_table_names():
        return
    columns = {c["name"] for c in insp.get_columns("settings")}
    if "starting_price" not in columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE settings ADD COLUMN starting_price FLOAT DEFAULT 1599.0"))
            conn.execute(text("UPDATE settings SET starting_price = 1599.0 WHERE starting_price IS NULL"))


def _ensure_order_delivery_columns() -> None:
    """Safely migrate existing orders table (SQLite & PostgreSQL) with delivery columns."""
    insp = inspect(engine)
    if "orders" not in insp.get_table_names():
        return
    columns = {c["name"] for c in insp.get_columns("orders")}
    additions = [
        ("delivery_type", "VARCHAR(40) DEFAULT 'Store Pickup'"),
        ("address_line", "TEXT"),
        ("landmark", "VARCHAR(200)"),
        ("city", "VARCHAR(100)"),
        ("pincode", "VARCHAR(10)"),
        ("payment_method", "VARCHAR(40) DEFAULT 'COD'"),
        ("payment_status", "VARCHAR(40) DEFAULT 'pending'"),
        ("utr_number", "VARCHAR(80)"),
        ("cod_fee", "FLOAT DEFAULT 0.0"),
        ("coupon_code", "VARCHAR(50)"),
        ("discount_amount", "FLOAT DEFAULT 0.0"),
    ]
    with engine.begin() as conn:
        for col_name, col_type in additions:
            if col_name not in columns:
                conn.execute(text(f"ALTER TABLE orders ADD COLUMN {col_name} {col_type}"))
        conn.execute(text("UPDATE orders SET delivery_type = 'Store Pickup' WHERE delivery_type IS NULL"))
        conn.execute(text("UPDATE orders SET payment_method = 'COD' WHERE payment_method IS NULL"))
        conn.execute(text("UPDATE orders SET payment_status = 'pending' WHERE payment_status IS NULL"))
        conn.execute(text("UPDATE orders SET cod_fee = 0.0 WHERE cod_fee IS NULL"))
        conn.execute(text("UPDATE orders SET discount_amount = 0.0 WHERE discount_amount IS NULL"))


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    _ensure_product_images_column()
    _ensure_settings_starting_price_column()
    _ensure_order_delivery_columns()
    db = SessionLocal()
    try:
        seed_database(db)
        _backfill_product_images(db)
    finally:
        db.close()
    yield


app = FastAPI(
    title="LENSCARE Optical API",
    description=f"Backend API for {STORE_INFO['name']} ({STORE_INFO['address']})",
    version="1.0.0",
    lifespan=lifespan,
)

raw_origins = os.getenv("ALLOWED_ORIGINS", "*")
allowed_origins = (
    ["*"]
    if raw_origins.strip() == "*"
    else [origin.strip() for origin in raw_origins.split(",") if origin.strip()]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=allowed_origins != ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Public static serving so Storefront customers can view uploaded product photos
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


def _generate_invoice_no(db: Session, year: int) -> str:
    prefix = f"#LC-{year}-"
    existing = (
        db.query(Bill.invoice_no)
        .filter(Bill.invoice_no.like(f"{prefix}%"))
        .all()
    )
    max_seq = 0
    for (inv,) in existing:
        suffix = inv.removeprefix(prefix)
        if suffix.isdigit():
            max_seq = max(max_seq, int(suffix))
    return f"{prefix}{max_seq + 1:03d}"


def _calculate_bill_totals(
    subtotal: float,
    discount: float,
    gst_percent: float,
    advance_paid: float,
) -> dict:
    taxable = max(0.0, float(subtotal or 0.0) - float(discount or 0.0))
    rate = max(0.0, float(gst_percent or 0.0))
    if rate <= 0.0:
        cgst = 0.0
        sgst = 0.0
    else:
        half_gst = rate / 2.0
        cgst = round(taxable * half_gst / 100.0, 2)
        sgst = round(taxable * half_gst / 100.0, 2)
    grand_total = round(taxable + cgst + sgst, 2)
    balance_due = round(max(0.0, grand_total - float(advance_paid or 0.0)), 2)
    return {
        "cgst": cgst,
        "sgst": sgst,
        "grand_total": grand_total,
        "balance_due": balance_due,
    }


def _deduct_stock_for_bill(db: Session, items_json: str) -> None:
    """Parse bill items_json and atomically deduct stock from matching products."""
    try:
        items = json.loads(items_json or "[]")
    except (json.JSONDecodeError, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid items_json: {exc}",
        ) from exc

    if not isinstance(items, list):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="items_json must be a JSON array of line items.",
        )

    for item in items:
        if not isinstance(item, dict):
            continue
        raw_product_id = item.get("product_id")
        if raw_product_id is None:
            raw_product_id = item.get("id")
        if raw_product_id is None or isinstance(raw_product_id, bool):
            continue
        try:
            product_id = int(raw_product_id)
        except (ValueError, TypeError):
            continue

        raw_qty = item.get("qty")
        if raw_qty is None:
            raw_qty = item.get("quantity", 1)
        try:
            qty = int(raw_qty)
        except (ValueError, TypeError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid quantity '{raw_qty}' for product_id {product_id}.",
            ) from exc

        if qty <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Quantity must be positive for product_id {product_id}.",
            )

        product = db.query(Product).filter(Product.id == product_id).first()
        if product is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Product with id {product_id} not found.",
            )
        if product.stock < qty:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient stock for '{product.name}' "
                    f"(available: {product.stock}, requested: {qty})."
                ),
            )
        product.stock -= qty


# ---------------------------------------------------------------------------
# Health & Info
# ---------------------------------------------------------------------------
@app.get("/", tags=["General"])
def read_root():
    return {**STORE_INFO, "status": "ok"}


@app.get("/health", tags=["General"])
def health_check():
    return {"status": "healthy", "database": DB_BACKEND}


# ---------------------------------------------------------------------------
# Auth (Shop Owner)
# ---------------------------------------------------------------------------
@app.post("/api/auth/login", response_model=LoginResponse, tags=["Auth"])
def login_owner(payload: LoginRequest):
    username = authenticate_owner(payload.username, payload.password)
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )
    token, expires_in = create_access_token(username=username, role="owner")
    return LoginResponse(
        access_token=token,
        token_type="bearer",
        role="owner",
        username=username,
        expires_in=expires_in,
    )


@app.get("/api/auth/me", tags=["Auth"])
def get_current_owner(owner: dict = Depends(require_owner)):
    return {"username": owner.get("sub"), "role": owner.get("role")}


@app.get("/api/store-info", tags=["General"])
def get_public_store_info(db: Session = Depends(get_db)):
    """Public non-sensitive store metadata for Customer Storefront WhatsApp CTAs."""
    setting = db.query(Settings).first()
    return {
        "name": STORE_INFO["name"],
        "address": STORE_INFO["address"],
        "payee_name": setting.payee_name if setting else "LENSCARE Optical",
        "upi_id": setting.upi_id if setting else None,
        "shop_phone": setting.shop_phone if setting else None,
        "google_review_link": setting.google_review_link if setting else None,
        "starting_price": (
            float(setting.starting_price)
            if (setting and setting.starting_price is not None)
            else 1599.0
        ),
    }


# ---------------------------------------------------------------------------
# Products
# ---------------------------------------------------------------------------
def _get_review_stats_map(db: Session) -> dict[int, tuple[Optional[float], int]]:
    rows = (
        db.query(
            ProductReview.product_id,
            func.avg(ProductReview.rating),
            func.count(ProductReview.id),
        )
        .group_by(ProductReview.product_id)
        .all()
    )
    return {
        pid: (round(float(avg_val), 1) if avg_val is not None else None, int(cnt))
        for pid, avg_val, cnt in rows
    }


def _attach_review_stats(product: Product, stats_map: dict[int, tuple[Optional[float], int]]) -> ProductOut:
    out = ProductOut.model_validate(product)
    avg_rating, count = stats_map.get(product.id, (None, 0))
    out.average_rating = avg_rating
    out.review_count = count
    return out


@app.get("/api/products", response_model=List[ProductOut], tags=["Products"])
def list_products(
    category: Optional[str] = Query(default=None),
    shape: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    query = db.query(Product)
    if category:
        query = query.filter(Product.category == category)
    if shape:
        query = query.filter(Product.shape == shape)
    if search:
        query = query.filter(Product.name.ilike(f"%{search}%"))
    products = query.order_by(Product.id.asc()).all()
    stats_map = _get_review_stats_map(db)
    return [_attach_review_stats(p, stats_map) for p in products]


@app.get("/api/products/{product_id}", response_model=ProductOut, tags=["Products"])
def get_product(product_id: int, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    stats_map = _get_review_stats_map(db)
    return _attach_review_stats(product, stats_map)


@app.get(
    "/api/products/{product_id}/reviews",
    response_model=ProductReviewsResponse,
    tags=["Reviews"],
)
def get_product_reviews(product_id: int, db: Session = Depends(get_db)):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    reviews = (
        db.query(ProductReview)
        .filter(ProductReview.product_id == product_id)
        .order_by(ProductReview.id.desc())
        .all()
    )
    count = len(reviews)
    avg_rating = round(sum(r.rating for r in reviews) / count, 1) if count else None
    return ProductReviewsResponse(
        product_id=product_id,
        average_rating=avg_rating,
        review_count=count,
        reviews=[ProductReviewOut.model_validate(r) for r in reviews],
    )


@app.post(
    "/api/products/{product_id}/reviews",
    response_model=ProductReviewOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Reviews"],
)
def create_product_review(
    product_id: int,
    payload: ProductReviewCreate,
    db: Session = Depends(get_db),
):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    review = ProductReview(
        product_id=product_id,
        customer_name=payload.customer_name.strip(),
        rating=payload.rating,
        comment=(payload.comment or "").strip() or None,
    )
    db.add(review)
    db.commit()
    db.refresh(review)
    return review


@app.delete("/api/reviews/{review_id}", tags=["Reviews"])
def delete_review(
    review_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    review = db.query(ProductReview).filter(ProductReview.id == review_id).first()
    if not review:
        raise HTTPException(status_code=404, detail="Review not found")
    db.delete(review)
    db.commit()
    return {"deleted": True, "id": review_id, "message": "Review deleted successfully."}


@app.post(
    "/api/products/upload-image",
    tags=["Products"],
)
async def upload_product_image(
    file: UploadFile = File(...),
    _: dict = Depends(require_owner),
):
    """Owner-only single product photo upload compressed to a persistent DB-ready data URI."""
    filename, image_url, size_bytes = await _encode_product_image(file)
    return {"filename": filename, "image_url": image_url, "size_bytes": size_bytes}


@app.post(
    "/api/products/upload-images",
    tags=["Products"],
)
async def upload_product_images(
    files: List[UploadFile] = File(...),
    _: dict = Depends(require_owner),
):
    """Owner-only multi-image upload (max 5) compressed to persistent DB-ready data URIs."""
    if not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please select at least one image.",
        )
    if len(files) > MAX_PRODUCT_IMAGES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can upload at most {MAX_PRODUCT_IMAGES} images at once.",
        )

    urls: list[str] = []
    sizes: list[int] = []
    for f in files:
        _, image_url, size_bytes = await _encode_product_image(f)
        urls.append(image_url)
        sizes.append(size_bytes)

    return {"image_urls": urls, "sizes_bytes": sizes}


@app.post(
    "/api/products",
    response_model=ProductOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Products"],
)
def create_product(
    payload: ProductCreate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    data = payload.model_dump()
    normalized_images = _normalize_images_list(data.get("images"), data.get("image_url"))
    data["images"] = json.dumps(normalized_images)
    data["image_url"] = normalized_images[0] if normalized_images else None

    product = Product(**data)
    db.add(product)
    db.commit()
    db.refresh(product)
    return product


@app.put("/api/products/{product_id}", response_model=ProductOut, tags=["Products"])
@app.patch("/api/products/{product_id}", response_model=ProductOut, tags=["Products"])
def update_product(
    product_id: int,
    payload: ProductUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    updates = payload.model_dump(exclude_unset=True)
    has_images = "images" in updates
    has_image_url = "image_url" in updates

    images_val = updates.pop("images", None)
    image_url_val = updates.pop("image_url", None)

    for field, value in updates.items():
        setattr(product, field, value)

    if has_images:
        normalized_images = _normalize_images_list(images_val, None)
        product.images = json.dumps(normalized_images)
        product.image_url = normalized_images[0] if normalized_images else None
    elif has_image_url:
        normalized_images = _normalize_images_list(None, image_url_val)
        product.images = json.dumps(normalized_images)
        product.image_url = normalized_images[0] if normalized_images else None

    db.commit()
    db.refresh(product)
    return product


@app.delete(
    "/api/products/{product_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Products"],
)
def delete_product(
    product_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    db.delete(product)
    db.commit()


# ---------------------------------------------------------------------------
# Bills & Prescriptions
# ---------------------------------------------------------------------------
@app.get("/api/bills", response_model=List[BillOut], tags=["Bills"])
def list_bills(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    search: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    query = db.query(Bill).options(
        joinedload(Bill.prescription),
        joinedload(Bill.payments),
    )
    if status_filter:
        query = query.filter(Bill.status == status_filter)
    if search:
        pattern = f"%{search}%"
        query = query.filter(
            (Bill.customer_name.ilike(pattern))
            | (Bill.phone.ilike(pattern))
            | (Bill.invoice_no.ilike(pattern))
        )
    return query.order_by(Bill.id.desc()).all()


@app.get("/api/bills/{bill_id}", response_model=BillOut, tags=["Bills"])
def get_bill(
    bill_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    bill = (
        db.query(Bill)
        .options(
            joinedload(Bill.prescription),
            joinedload(Bill.payments),
        )
        .filter(Bill.id == bill_id)
        .first()
    )
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")
    return bill


@app.post(
    "/api/bills",
    response_model=BillOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Bills"],
)
def create_bill(
    payload: BillCreate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    totals = _calculate_bill_totals(
        subtotal=payload.subtotal,
        discount=payload.discount,
        gst_percent=payload.gst_percent,
        advance_paid=payload.advance_paid,
    )
    bill_status = payload.status or (
        "Paid" if totals["balance_due"] <= 0 else "Partial"
    )
    invoice_no = _generate_invoice_no(db, payload.date.year)

    bill = Bill(
        invoice_no=invoice_no,
        customer_name=payload.customer_name,
        phone=payload.phone,
        age=payload.age,
        date=payload.date,
        delivery_date=payload.delivery_date,
        status=bill_status,
        payment_mode=payload.payment_mode,
        subtotal=round(payload.subtotal, 2),
        discount=round(payload.discount, 2),
        gst_percent=payload.gst_percent,
        cgst=totals["cgst"],
        sgst=totals["sgst"],
        grand_total=totals["grand_total"],
        advance_paid=round(payload.advance_paid, 2),
        balance_due=totals["balance_due"],
        items_json=payload.items_json,
    )
    if payload.prescription is not None:
        bill.prescription = Prescription(**payload.prescription.model_dump())

    if payload.advance_paid and payload.advance_paid > 0:
        bill.payments.append(
            BillPayment(
                amount=round(payload.advance_paid, 2),
                payment_date=payload.date,
                payment_mode=payload.payment_mode or "UPI",
                note="Initial advance at booking",
            )
        )

    # Deduct inventory atomically before committing bill + prescription + initial payment
    _deduct_stock_for_bill(db, payload.items_json)

    db.add(bill)
    db.commit()
    db.refresh(bill)
    return bill


def _compute_subtotal_from_items(items: list) -> float:
    total = 0.0
    for item in items:
        if not isinstance(item, dict):
            continue
        raw_qty = item.get("qty")
        if raw_qty is None:
            raw_qty = item.get("quantity", 1)
        try:
            qty = max(0, int(raw_qty))
            price = max(0.0, float(item.get("price", 0.0)))
        except (ValueError, TypeError):
            continue
        total += qty * price
    return round(total, 2)


@app.put("/api/bills/{bill_id}", response_model=BillOut, tags=["Bills"])
@app.patch("/api/bills/{bill_id}", response_model=BillOut, tags=["Bills"])
def update_bill(
    bill_id: int,
    payload: BillUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    bill = (
        db.query(Bill)
        .options(
            joinedload(Bill.prescription),
            joinedload(Bill.payments),
        )
        .filter(Bill.id == bill_id)
        .first()
    )
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")

    updates = payload.model_dump(exclude_unset=True)
    rx_data = updates.pop("prescription", None)
    items_list = updates.pop("items", None)
    provided_items_json = updates.pop("items_json", None)

    parsed_items = None
    if items_list is not None:
        if not isinstance(items_list, list):
            raise HTTPException(status_code=400, detail="items must be a JSON array.")
        parsed_items = items_list
        bill.items_json = json.dumps(items_list)
    elif provided_items_json is not None:
        try:
            loaded = json.loads(provided_items_json or "[]")
        except (json.JSONDecodeError, TypeError) as exc:
            raise HTTPException(status_code=400, detail=f"Invalid items_json: {exc}") from exc
        if not isinstance(loaded, list):
            raise HTTPException(status_code=400, detail="items_json must be a JSON array.")
        parsed_items = loaded
        bill.items_json = json.dumps(loaded)

    for field, value in updates.items():
        setattr(bill, field, value)

    # Safely recalculate subtotal from line items when items are provided
    if parsed_items is not None:
        bill.subtotal = _compute_subtotal_from_items(parsed_items)
    elif "subtotal" in updates and updates["subtotal"] is not None:
        bill.subtotal = round(float(updates["subtotal"]), 2)

    bill.discount = round(max(0.0, float(bill.discount or 0.0)), 2)
    bill.advance_paid = round(max(0.0, float(bill.advance_paid or 0.0)), 2)

    totals = _calculate_bill_totals(
        subtotal=bill.subtotal,
        discount=bill.discount,
        gst_percent=bill.gst_percent,
        advance_paid=bill.advance_paid,
    )
    bill.cgst = totals["cgst"]
    bill.sgst = totals["sgst"]
    bill.grand_total = totals["grand_total"]
    bill.balance_due = totals["balance_due"]

    if rx_data is not None:
        if bill.prescription is None:
            bill.prescription = Prescription(**rx_data)
        else:
            for field, value in rx_data.items():
                setattr(bill.prescription, field, value)

    db.commit()
    db.refresh(bill)
    return bill


@app.post("/api/bills/{bill_id}/payments", response_model=BillOut, tags=["Bills"])
def add_bill_payment(
    bill_id: int,
    payload: BillPaymentCreate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    """Record a subsequent advance or final payment installment on an existing bill."""
    bill = (
        db.query(Bill)
        .options(
            joinedload(Bill.prescription),
            joinedload(Bill.payments),
        )
        .filter(Bill.id == bill_id)
        .first()
    )
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")

    amount = round(float(payload.amount), 2)
    payment = BillPayment(
        bill_id=bill.id,
        amount=amount,
        payment_date=payload.payment_date,
        payment_mode=payload.payment_mode,
        note=(payload.note or "").strip() or None,
    )
    db.add(payment)

    bill.advance_paid = round(float(bill.advance_paid or 0.0) + amount, 2)
    bill.payment_mode = payload.payment_mode
    bill.balance_due = round(max(0.0, float(bill.grand_total or 0.0) - bill.advance_paid), 2)
    bill.status = "Paid" if bill.balance_due <= 0.0 else "Partial"

    db.commit()
    db.refresh(bill)
    return bill


@app.delete(
    "/api/bills/{bill_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["Bills"],
)
def delete_bill(
    bill_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    bill = db.query(Bill).filter(Bill.id == bill_id).first()
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")
    db.delete(bill)
    db.commit()


@app.post("/api/bills/{bill_id}/send-whatsapp", tags=["Bills"])
async def send_bill_whatsapp(
    bill_id: int,
    pdf: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    bill = (
        db.query(Bill)
        .options(joinedload(Bill.prescription))
        .filter(Bill.id == bill_id)
        .first()
    )
    if not bill:
        raise HTTPException(status_code=404, detail="Bill not found")

    pdf_bytes = await pdf.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    if len(pdf_bytes) > 16 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="PDF file exceeds 16 MB limit.")

    setting = db.query(Settings).first()
    google_review_link = setting.google_review_link if setting else None

    try:
        result = send_bill_pdf_via_whatsapp(
            pdf_bytes=pdf_bytes,
            customer_phone=bill.phone,
            invoice_no=bill.invoice_no,
            grand_total=bill.grand_total,
            balance_due=bill.balance_due,
            google_review_link=google_review_link,
        )
        return result
    except WhatsAppNotConfiguredError as exc:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"sent": False, "configured": False, "detail": str(exc)},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except WhatsAppAPIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Orders
# ---------------------------------------------------------------------------
def _to_track_out(order: Order) -> OrderTrackOut:
    items: list[OrderTrackItem] = []
    try:
        raw_items = json.loads(order.cart_items_json or "[]")
        if isinstance(raw_items, list):
            for entry in raw_items:
                if not isinstance(entry, dict):
                    continue
                items.append(
                    OrderTrackItem(
                        name=str(entry.get("name") or "Eyewear Item"),
                        qty=int(entry.get("qty") or entry.get("quantity") or 1),
                        lens_type=entry.get("lens_type") or order.lens_type,
                        price=float(entry["price"]) if entry.get("price") is not None else None,
                    )
                )
    except (json.JSONDecodeError, TypeError, ValueError):
        items = []

    return OrderTrackOut(
        id=order.id,
        customer_name=order.customer_name,
        lens_type=order.lens_type,
        items=items,
        total_amount=order.total_amount,
        status=order.status,
        delivery_type=order.delivery_type or "Store Pickup",
        created_at=order.created_at,
    )


@app.get("/api/orders/track", response_model=List[OrderTrackOut], tags=["Orders"])
def track_orders(
    query: str = Query(..., min_length=1, description="Phone number or Order ID (e.g. #ORD-1)"),
    db: Session = Depends(get_db),
):
    """Public customer-facing order tracking (returns non-sensitive order info only)."""
    cleaned = query.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Please enter a phone number or Order ID.")

    # Match Order ID formats: "1", "ORD-1", "#ORD-1", "ord 1"
    id_match = re.fullmatch(r"#?ord[- ]?(\d+)", cleaned, flags=re.IGNORECASE)
    if id_match:
        order_id = int(id_match.group(1))
        order = db.query(Order).filter(Order.id == order_id).first()
        return [_to_track_out(order)] if order else []

    digits = re.sub(r"\D", "", cleaned)
    if not digits:
        return []

    if len(digits) < 10:
        # Short numeric query -> treat as Order ID
        order = db.query(Order).filter(Order.id == int(digits)).first()
        return [_to_track_out(order)] if order else []

    # 10+ digit phone query -> compare normalized last 10 digits across DB rows
    target_phone = digits[-10:]
    last4 = target_phone[-4:]
    candidates = (
        db.query(Order)
        .filter(Order.phone.ilike(f"%{last4}%"))
        .order_by(Order.id.desc())
        .all()
    )
    matched = [
        order
        for order in candidates
        if re.sub(r"\D", "", order.phone or "")[-10:] == target_phone
    ]
    return [_to_track_out(order) for order in matched]


@app.get("/api/orders", response_model=List[OrderOut], tags=["Orders"])
def list_orders(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    query = db.query(Order)
    if status_filter:
        query = query.filter(Order.status == status_filter)
    return query.order_by(Order.id.desc()).all()


PROMO_COUPONS = {
    "LENSCARE10": {"type": "percent", "value": 10, "max_discount": 500, "min_subtotal": 1000, "label": "10% off (up to ₹500)"},
    "WELCOME200": {"type": "flat", "value": 200, "min_subtotal": 1500, "label": "₹200 flat off"},
    "FIRST5": {"type": "percent", "value": 5, "max_discount": 300, "min_subtotal": 500, "label": "5% off (up to ₹300)"},
}


@app.post("/api/orders/validate-coupon", tags=["Orders"])
def validate_order_coupon(payload: OrderCouponValidateRequest):
    code = payload.code.strip().upper()
    rule = PROMO_COUPONS.get(code)
    if not rule:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invalid promo or gift code.",
        )
    if payload.subtotal < rule["min_subtotal"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Code {code} requires a minimum order subtotal of ₹{rule['min_subtotal']:.0f}.",
        )
    if rule["type"] == "percent":
        discount = round(min(payload.subtotal * rule["value"] / 100.0, rule["max_discount"]), 2)
    else:
        discount = round(min(float(rule["value"]), payload.subtotal), 2)
    return {
        "valid": True,
        "code": code,
        "label": rule["label"],
        "discount_amount": discount,
    }


@app.post(
    "/api/orders",
    response_model=OrderOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Orders"],
)
def create_order(payload: OrderCreate, db: Session = Depends(get_db)):
    data = payload.model_dump()
    if data.get("delivery_type") == "Home Delivery":
        addr = (data.get("address_line") or "").strip()
        city = (data.get("city") or "").strip()
        pin = re.sub(r"\D", "", data.get("pincode") or "")
        if not addr:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Full delivery address is required for Home Delivery.",
            )
        if not city:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="City is required for Home Delivery.",
            )
        if len(pin) != 6:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please enter a valid 6-digit Pincode for Home Delivery.",
            )
        data["address_line"] = addr
        data["landmark"] = (data.get("landmark") or "").strip() or None
        data["city"] = city
        data["pincode"] = pin
    else:
        data["delivery_type"] = "Store Pickup"
        data["address_line"] = None
        data["landmark"] = None
        data["city"] = None
        data["pincode"] = None

    raw_method = (data.get("payment_method") or "COD").strip().upper()
    if raw_method not in {"COD", "UPI", "CARD", "EMI"}:
        raw_method = "COD"
    utr = (data.get("utr_number") or "").strip() or None
    data["payment_method"] = raw_method
    data["utr_number"] = utr
    if raw_method == "UPI" and utr:
        data["payment_status"] = "verification_pending"
    elif raw_method == "COD":
        data["payment_status"] = "pending"
    else:
        data["payment_status"] = (data.get("payment_status") or "pending").strip().lower()
    data["cod_fee"] = max(0.0, round(float(data.get("cod_fee") or 0.0), 2))
    data["coupon_code"] = (data.get("coupon_code") or "").strip().upper() or None
    data["discount_amount"] = max(0.0, round(float(data.get("discount_amount") or 0.0), 2))

    order = Order(**data)
    db.add(order)
    db.commit()
    db.refresh(order)
    return order


@app.patch("/api/orders/{order_id}", response_model=OrderOut, tags=["Orders"])
def update_order(
    order_id: int,
    payload: OrderUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(order, field, value)
    db.commit()
    db.refresh(order)
    return order


@app.put("/api/orders/{order_id}/status", response_model=OrderOut, tags=["Orders"])
@app.patch("/api/orders/{order_id}/status", response_model=OrderOut, tags=["Orders"])
def update_order_status(
    order_id: int,
    payload: OrderStatusUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    order.status = payload.status
    db.commit()
    db.refresh(order)
    return order


@app.post("/api/orders/{order_id}/send-whatsapp", tags=["Orders"])
async def send_order_whatsapp(
    order_id: int,
    pdf: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Upload Storefront Order PDF and deliver it to the customer's WhatsApp."""
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    pdf_bytes = await pdf.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    if len(pdf_bytes) > 16 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="PDF file exceeds 16 MB limit.")

    setting = db.query(Settings).first()
    google_review_link = setting.google_review_link if setting else None

    filename = f"LENSCARE_ORD-{order.id}.pdf"
    caption = build_order_caption(
        order_id=order.id,
        customer_name=order.customer_name,
        lens_type=order.lens_type,
        total_amount=order.total_amount,
        status=order.status,
        google_review_link=google_review_link,
        delivery_type=order.delivery_type or "Store Pickup",
        address_line=order.address_line,
        landmark=order.landmark,
        city=order.city,
        pincode=order.pincode,
    )

    try:
        return send_pdf_via_whatsapp(
            pdf_bytes=pdf_bytes,
            customer_phone=order.phone,
            filename=filename,
            caption=caption,
        )
    except WhatsAppNotConfiguredError as exc:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"sent": False, "configured": False, "detail": str(exc)},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except WhatsAppAPIError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.delete("/api/orders/{order_id}", tags=["Orders"])
def delete_order(
    order_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    db.delete(order)
    db.commit()
    return {
        "deleted": True,
        "id": order_id,
        "message": f"Order #ORD-{order_id} deleted successfully.",
    }


# ---------------------------------------------------------------------------
# Lens Types (dynamic options for Storefront & Owner Panel)
# ---------------------------------------------------------------------------
@app.get("/api/lens-types", response_model=List[LensTypeOut], tags=["Lens Types"])
def list_lens_types(
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    query = db.query(LensType)
    if not include_inactive:
        query = query.filter(LensType.is_active.is_(True))
    return query.order_by(LensType.sort_order.asc(), LensType.id.asc()).all()


@app.post(
    "/api/lens-types",
    response_model=LensTypeOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Lens Types"],
)
def create_lens_type(
    payload: LensTypeCreate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    clean_name = payload.name.strip()
    existing = db.query(LensType).filter(func.lower(LensType.name) == clean_name.lower()).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Lens type '{clean_name}' already exists.",
        )

    lens = LensType(
        name=clean_name,
        description=(payload.description or "").strip() or None,
        price=round(float(payload.price), 2),
        is_active=payload.is_active,
        sort_order=payload.sort_order,
    )
    db.add(lens)
    db.commit()
    db.refresh(lens)
    return lens


@app.put("/api/lens-types/{lens_type_id}", response_model=LensTypeOut, tags=["Lens Types"])
@app.patch("/api/lens-types/{lens_type_id}", response_model=LensTypeOut, tags=["Lens Types"])
def update_lens_type(
    lens_type_id: int,
    payload: LensTypeUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    lens = db.query(LensType).filter(LensType.id == lens_type_id).first()
    if not lens:
        raise HTTPException(status_code=404, detail="Lens type not found")

    updates = payload.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"] is not None:
        clean_name = updates["name"].strip()
        dup = (
            db.query(LensType)
            .filter(func.lower(LensType.name) == clean_name.lower(), LensType.id != lens_type_id)
            .first()
        )
        if dup:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Another lens type named '{clean_name}' already exists.",
            )
        updates["name"] = clean_name
    if "description" in updates:
        updates["description"] = (updates["description"] or "").strip() or None
    if "price" in updates and updates["price"] is not None:
        updates["price"] = round(float(updates["price"]), 2)

    for field, value in updates.items():
        setattr(lens, field, value)

    db.commit()
    db.refresh(lens)
    return lens


@app.delete("/api/lens-types/{lens_type_id}", tags=["Lens Types"])
def delete_lens_type(
    lens_type_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    lens = db.query(LensType).filter(LensType.id == lens_type_id).first()
    if not lens:
        raise HTTPException(status_code=404, detail="Lens type not found")
    name = lens.name
    db.delete(lens)
    db.commit()
    return {"deleted": True, "id": lens_type_id, "message": f"Lens type '{name}' deleted."}


# ---------------------------------------------------------------------------
# Promo Posters (Storefront advertisement carousel — persisted in DB)
# ---------------------------------------------------------------------------
MAX_POSTER_BYTES = 4 * 1024 * 1024  # 4 MB
POSTER_MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


async def _encode_poster_to_data_url(file: UploadFile) -> str:
    original_name = Path(file.filename or "").name
    ext = Path(original_name).suffix.lower()
    if ext not in POSTER_MIME_BY_EXT:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported poster format '{ext or original_name}'. Allowed: JPG, JPEG, PNG, WEBP.",
        )

    content_type = (file.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file must be an image.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Poster image file is empty.")
    if len(data) > MAX_POSTER_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Poster image exceeds 4 MB limit.",
        )

    mime = POSTER_MIME_BY_EXT[ext]
    b64 = base64.b64encode(data).decode("ascii")
    return f"data:{mime};base64,{b64}"


@app.get("/api/posters", response_model=List[PromoPosterOut], tags=["Promo Posters"])
def list_promo_posters(
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    query = db.query(PromoPoster)
    if not include_inactive:
        query = query.filter(PromoPoster.is_active.is_(True))
    return query.order_by(PromoPoster.sort_order.asc(), PromoPoster.id.desc()).all()


@app.post(
    "/api/posters",
    response_model=PromoPosterOut,
    status_code=status.HTTP_201_CREATED,
    tags=["Promo Posters"],
)
async def create_promo_poster(
    title: Optional[str] = Form(default=None),
    badge_text: Optional[str] = Form(default=None),
    subtitle: Optional[str] = Form(default=None),
    image_url: Optional[str] = Form(default=None),
    sort_order: int = Form(default=0),
    is_active: bool = Form(default=True),
    file: Optional[UploadFile] = File(default=None),
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    """Owner-only poster create. Uploads are stored as base64 data URIs in DB to survive Render restarts."""
    final_image_url: Optional[str] = None
    if file is not None and file.filename:
        final_image_url = await _encode_poster_to_data_url(file)
    elif image_url and image_url.strip():
        final_image_url = image_url.strip()

    if not final_image_url:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please upload a poster image file or paste an image URL.",
        )

    poster = PromoPoster(
        title=(title or "").strip() or None,
        badge_text=(badge_text or "").strip() or None,
        subtitle=(subtitle or "").strip() or None,
        image_url=final_image_url,
        sort_order=sort_order,
        is_active=is_active,
    )
    db.add(poster)
    db.commit()
    db.refresh(poster)
    return poster


@app.put("/api/posters/{poster_id}", response_model=PromoPosterOut, tags=["Promo Posters"])
@app.patch("/api/posters/{poster_id}", response_model=PromoPosterOut, tags=["Promo Posters"])
def update_promo_poster(
    poster_id: int,
    payload: PromoPosterUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    poster = db.query(PromoPoster).filter(PromoPoster.id == poster_id).first()
    if not poster:
        raise HTTPException(status_code=404, detail="Promo poster not found")

    updates = payload.model_dump(exclude_unset=True)
    for str_field in ("title", "badge_text", "subtitle"):
        if str_field in updates:
            updates[str_field] = (updates[str_field] or "").strip() or None
    if "image_url" in updates:
        cleaned_url = (updates["image_url"] or "").strip()
        if not cleaned_url:
            raise HTTPException(status_code=400, detail="image_url cannot be empty.")
        updates["image_url"] = cleaned_url

    for field, value in updates.items():
        setattr(poster, field, value)

    db.commit()
    db.refresh(poster)
    return poster


@app.delete("/api/posters/{poster_id}", tags=["Promo Posters"])
def delete_promo_poster(
    poster_id: int,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    poster = db.query(PromoPoster).filter(PromoPoster.id == poster_id).first()
    if not poster:
        raise HTTPException(status_code=404, detail="Promo poster not found")
    db.delete(poster)
    db.commit()
    return {"deleted": True, "id": poster_id, "message": "Promo poster deleted successfully."}


# ---------------------------------------------------------------------------
# Store Settings
# ---------------------------------------------------------------------------
@app.get("/api/settings", response_model=SettingsOut, tags=["Settings"])
def get_settings(
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    setting = db.query(Settings).first()
    if not setting:
        setting = Settings(**DEFAULT_SETTINGS)
        db.add(setting)
        db.commit()
        db.refresh(setting)
    return setting


@app.put("/api/settings", response_model=SettingsOut, tags=["Settings"])
def update_settings(
    payload: SettingsUpdate,
    db: Session = Depends(get_db),
    _: dict = Depends(require_owner),
):
    setting = db.query(Settings).first()
    if not setting:
        setting = Settings(**DEFAULT_SETTINGS)
        db.add(setting)
        db.flush()
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(setting, field, value)
    db.commit()
    db.refresh(setting)
    return setting
