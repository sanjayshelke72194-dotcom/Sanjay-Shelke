from datetime import date as dt_date, datetime, timezone

from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship

from database import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Product(Base):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(200), nullable=False, index=True)
    category = Column(String(100), nullable=False, index=True)
    shape = Column(String(100), nullable=True)
    price = Column(Float, nullable=False)
    stock = Column(Integer, nullable=False, default=0)
    image_url = Column(Text, nullable=True)
    images = Column(Text, nullable=True, default="[]")
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)

    reviews = relationship(
        "ProductReview",
        back_populates="product",
        order_by="ProductReview.id.desc()",
        cascade="all, delete-orphan",
    )


class ProductReview(Base):
    __tablename__ = "product_reviews"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(
        Integer,
        ForeignKey("products.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    customer_name = Column(String(150), nullable=False)
    rating = Column(Integer, nullable=False)
    comment = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)

    product = relationship("Product", back_populates="reviews")


class Bill(Base):
    __tablename__ = "bills"

    id = Column(Integer, primary_key=True, index=True)
    invoice_no = Column(String(30), unique=True, nullable=False, index=True)
    customer_name = Column(String(150), nullable=False, index=True)
    phone = Column(String(20), nullable=False, index=True)
    age = Column(Integer, nullable=True)
    date = Column(Date, nullable=False, default=dt_date.today)
    delivery_date = Column(Date, nullable=True)
    # Expected values: "Paid" | "Partial" | "Ready for Pickup"
    status = Column(String(50), nullable=False, default="Partial", index=True)
    payment_mode = Column(String(50), nullable=True)
    subtotal = Column(Float, nullable=False, default=0.0)
    discount = Column(Float, nullable=False, default=0.0)
    gst_percent = Column(Float, nullable=False, default=12.0)
    cgst = Column(Float, nullable=False, default=0.0)
    sgst = Column(Float, nullable=False, default=0.0)
    grand_total = Column(Float, nullable=False, default=0.0)
    advance_paid = Column(Float, nullable=False, default=0.0)
    balance_due = Column(Float, nullable=False, default=0.0)
    items_json = Column(Text, nullable=False, default="[]")

    prescription = relationship(
        "Prescription",
        back_populates="bill",
        uselist=False,
        cascade="all, delete-orphan",
    )
    payments = relationship(
        "BillPayment",
        back_populates="bill",
        order_by="BillPayment.id.asc()",
        cascade="all, delete-orphan",
    )


class BillPayment(Base):
    __tablename__ = "bill_payments"

    id = Column(Integer, primary_key=True, index=True)
    bill_id = Column(
        Integer,
        ForeignKey("bills.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    amount = Column(Float, nullable=False)
    payment_date = Column(Date, nullable=False, default=dt_date.today)
    payment_mode = Column(String(50), nullable=False, default="UPI")
    note = Column(String(200), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)

    bill = relationship("Bill", back_populates="payments")


class Prescription(Base):
    __tablename__ = "prescriptions"

    id = Column(Integer, primary_key=True, index=True)
    bill_id = Column(
        Integer,
        ForeignKey("bills.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    od_sph = Column(String(20), nullable=True)
    od_cyl = Column(String(20), nullable=True)
    od_axis = Column(String(20), nullable=True)
    od_add = Column(String(20), nullable=True)
    os_sph = Column(String(20), nullable=True)
    os_cyl = Column(String(20), nullable=True)
    os_axis = Column(String(20), nullable=True)
    os_add = Column(String(20), nullable=True)
    pd = Column(String(20), nullable=True)

    bill = relationship("Bill", back_populates="prescription")


class Order(Base):
    __tablename__ = "orders"

    id = Column(Integer, primary_key=True, index=True)
    customer_name = Column(String(150), nullable=False, index=True)
    phone = Column(String(20), nullable=False, index=True)
    cart_items_json = Column(Text, nullable=False, default="[]")
    lens_type = Column(String(100), nullable=True)
    rx_details_json = Column(Text, nullable=True)
    total_amount = Column(Float, nullable=False, default=0.0)
    status = Column(String(50), nullable=False, default="Pending", index=True)
    delivery_type = Column(String(40), nullable=False, default="Store Pickup")
    address_line = Column(Text, nullable=True)
    landmark = Column(String(200), nullable=True)
    city = Column(String(100), nullable=True)
    pincode = Column(String(10), nullable=True)
    payment_method = Column(String(40), nullable=False, default="COD")
    payment_status = Column(String(40), nullable=False, default="pending")
    utr_number = Column(String(80), nullable=True)
    cod_fee = Column(Float, nullable=False, default=0.0)
    coupon_code = Column(String(50), nullable=True)
    discount_amount = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)


class Settings(Base):
    __tablename__ = "settings"

    id = Column(Integer, primary_key=True, index=True)
    upi_id = Column(String(120), nullable=True)
    payee_name = Column(String(150), nullable=False, default="LENSCARE Optical")
    google_review_link = Column(String(500), nullable=True)
    shop_phone = Column(String(30), nullable=True)
    gstin = Column(String(30), nullable=True)
    starting_price = Column(Float, nullable=False, default=1599.0)


class LensType(Base):
    __tablename__ = "lens_types"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), unique=True, nullable=False, index=True)
    description = Column(String(250), nullable=True)
    price = Column(Float, nullable=False, default=0.0)
    is_active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)


class PromoPoster(Base):
    __tablename__ = "promo_posters"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(200), nullable=True)
    # Stores external HTTPS URL or persistent base64 data URI inside PostgreSQL/SQLite
    image_url = Column(Text, nullable=False)
    badge_text = Column(String(80), nullable=True)
    subtitle = Column(String(300), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
