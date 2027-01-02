import json
from datetime import date as dt_date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

BillStatus = Literal["Paid", "Partial", "Ready for Pickup"]
OrderStatus = Literal["Pending", "Shipped", "Completed"]
DeliveryType = Literal["Home Delivery", "Store Pickup"]


# ---------------------------------------------------------------------------
# Products
# ---------------------------------------------------------------------------
class ProductBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    category: str = Field(..., min_length=1, max_length=100)
    shape: Optional[str] = Field(default=None, max_length=100)
    price: float = Field(..., ge=0)
    stock: int = Field(default=0, ge=0)
    image_url: Optional[str] = Field(default=None)
    images: Optional[list[str]] = Field(default=None)


class ProductCreate(ProductBase):
    pass


class ProductUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    category: Optional[str] = Field(default=None, min_length=1, max_length=100)
    shape: Optional[str] = Field(default=None, max_length=100)
    price: Optional[float] = Field(default=None, ge=0)
    stock: Optional[int] = Field(default=None, ge=0)
    image_url: Optional[str] = Field(default=None)
    images: Optional[list[str]] = Field(default=None)


class ProductOut(ProductBase):
    id: int
    images: list[str] = Field(default_factory=list)
    average_rating: Optional[float] = None
    review_count: int = 0
    created_at: datetime

    @field_validator("images", mode="before")
    @classmethod
    def parse_images(cls, value):
        if value is None:
            return []
        if isinstance(value, str):
            try:
                parsed = json.loads(value or "[]")
                return [str(u) for u in parsed if isinstance(u, str) and u.strip()]
            except (json.JSONDecodeError, TypeError):
                return []
        if isinstance(value, list):
            return [str(u) for u in value if isinstance(u, str) and u.strip()]
        return []

    model_config = ConfigDict(from_attributes=True)


class ProductReviewCreate(BaseModel):
    customer_name: str = Field(..., min_length=1, max_length=150)
    rating: int = Field(..., ge=1, le=5)
    comment: Optional[str] = Field(default=None, max_length=1000)


class ProductReviewOut(BaseModel):
    id: int
    product_id: int
    customer_name: str
    rating: int
    comment: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ProductReviewsResponse(BaseModel):
    product_id: int
    average_rating: Optional[float] = None
    review_count: int = 0
    reviews: list[ProductReviewOut] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Prescriptions
# ---------------------------------------------------------------------------
class PrescriptionBase(BaseModel):
    od_sph: Optional[str] = Field(default=None, max_length=20)
    od_cyl: Optional[str] = Field(default=None, max_length=20)
    od_axis: Optional[str] = Field(default=None, max_length=20)
    od_add: Optional[str] = Field(default=None, max_length=20)
    os_sph: Optional[str] = Field(default=None, max_length=20)
    os_cyl: Optional[str] = Field(default=None, max_length=20)
    os_axis: Optional[str] = Field(default=None, max_length=20)
    os_add: Optional[str] = Field(default=None, max_length=20)
    pd: Optional[str] = Field(default=None, max_length=20)


class PrescriptionCreate(PrescriptionBase):
    pass


class PrescriptionOut(PrescriptionBase):
    id: int
    bill_id: int

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Bills
# ---------------------------------------------------------------------------
class BillCreate(BaseModel):
    customer_name: str = Field(..., min_length=1, max_length=150)
    phone: str = Field(..., min_length=5, max_length=20)
    age: Optional[int] = Field(default=None, ge=0, le=130)
    date: dt_date = Field(default_factory=dt_date.today)
    delivery_date: Optional[dt_date] = None
    status: Optional[BillStatus] = None
    payment_mode: Optional[str] = Field(default=None, max_length=50)
    subtotal: float = Field(..., ge=0)
    discount: float = Field(default=0.0, ge=0)
    gst_percent: float = Field(default=12.0, ge=0, le=100)
    advance_paid: float = Field(default=0.0, ge=0)
    items_json: str = Field(default="[]")
    prescription: Optional[PrescriptionCreate] = None


class BillUpdate(BaseModel):
    customer_name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    phone: Optional[str] = Field(default=None, min_length=5, max_length=20)
    age: Optional[int] = Field(default=None, ge=0, le=130)
    date: Optional[dt_date] = None
    delivery_date: Optional[dt_date] = None
    status: Optional[BillStatus] = None
    payment_mode: Optional[str] = Field(default=None, max_length=50)
    subtotal: Optional[float] = Field(default=None, ge=0)
    discount: Optional[float] = Field(default=None, ge=0)
    gst_percent: Optional[float] = Field(default=None, ge=0, le=100)
    advance_paid: Optional[float] = Field(default=None, ge=0)
    items: Optional[list[dict]] = None
    items_json: Optional[str] = None
    prescription: Optional[PrescriptionCreate] = None


class BillPaymentCreate(BaseModel):
    amount: float = Field(..., gt=0)
    payment_date: dt_date = Field(default_factory=dt_date.today)
    payment_mode: str = Field(default="UPI", min_length=1, max_length=50)
    note: Optional[str] = Field(default=None, max_length=200)


class BillPaymentOut(BaseModel):
    id: int
    bill_id: int
    amount: float
    payment_date: dt_date
    payment_mode: str
    note: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class BillOut(BaseModel):
    id: int
    invoice_no: str
    customer_name: str
    phone: str
    age: Optional[int]
    date: dt_date
    delivery_date: Optional[dt_date]
    status: str
    payment_mode: Optional[str]
    subtotal: float
    discount: float
    gst_percent: float
    cgst: float
    sgst: float
    grand_total: float
    advance_paid: float
    balance_due: float
    items_json: str
    prescription: Optional[PrescriptionOut] = None
    payments: list[BillPaymentOut] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Orders
# ---------------------------------------------------------------------------
class OrderCreate(BaseModel):
    customer_name: str = Field(..., min_length=1, max_length=150)
    phone: str = Field(..., min_length=5, max_length=20)
    cart_items_json: str = Field(default="[]")
    lens_type: Optional[str] = Field(default=None, max_length=100)
    rx_details_json: Optional[str] = None
    total_amount: float = Field(..., ge=0)
    status: str = Field(default="Pending", max_length=50)
    delivery_type: DeliveryType = Field(default="Store Pickup")
    address_line: Optional[str] = Field(default=None, max_length=500)
    landmark: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    pincode: Optional[str] = Field(default=None, max_length=10)
    payment_method: str = Field(default="COD", max_length=40)
    payment_status: str = Field(default="pending", max_length=40)
    utr_number: Optional[str] = Field(default=None, max_length=80)
    cod_fee: float = Field(default=0.0, ge=0)
    coupon_code: Optional[str] = Field(default=None, max_length=50)
    discount_amount: float = Field(default=0.0, ge=0)


class OrderCouponValidateRequest(BaseModel):
    code: str = Field(..., min_length=1, max_length=50)
    subtotal: float = Field(..., ge=0)


class OrderUpdate(BaseModel):
    status: Optional[str] = Field(default=None, max_length=50)
    lens_type: Optional[str] = Field(default=None, max_length=100)
    rx_details_json: Optional[str] = None
    total_amount: Optional[float] = Field(default=None, ge=0)
    delivery_type: Optional[DeliveryType] = None
    address_line: Optional[str] = Field(default=None, max_length=500)
    landmark: Optional[str] = Field(default=None, max_length=200)
    city: Optional[str] = Field(default=None, max_length=100)
    pincode: Optional[str] = Field(default=None, max_length=10)
    payment_method: Optional[str] = Field(default=None, max_length=40)
    payment_status: Optional[str] = Field(default=None, max_length=40)
    utr_number: Optional[str] = Field(default=None, max_length=80)


class OrderStatusUpdate(BaseModel):
    status: OrderStatus


class OrderOut(BaseModel):
    id: int
    customer_name: str
    phone: str
    cart_items_json: str
    lens_type: Optional[str]
    rx_details_json: Optional[str]
    total_amount: float
    status: str
    delivery_type: str = "Store Pickup"
    address_line: Optional[str] = None
    landmark: Optional[str] = None
    city: Optional[str] = None
    pincode: Optional[str] = None
    payment_method: str = "COD"
    payment_status: str = "pending"
    utr_number: Optional[str] = None
    cod_fee: float = 0.0
    coupon_code: Optional[str] = None
    discount_amount: float = 0.0
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class OrderTrackItem(BaseModel):
    name: str
    qty: int = 1
    lens_type: Optional[str] = None
    price: Optional[float] = None


class OrderTrackOut(BaseModel):
    id: int
    customer_name: str
    lens_type: Optional[str]
    items: list[OrderTrackItem]
    total_amount: float
    status: str
    delivery_type: str = "Store Pickup"
    created_at: datetime


# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=1, max_length=200)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str = "owner"
    username: str
    expires_in: int


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
class SettingsUpdate(BaseModel):
    upi_id: Optional[str] = Field(default=None, max_length=120)
    payee_name: Optional[str] = Field(default=None, max_length=150)
    google_review_link: Optional[str] = Field(default=None, max_length=500)
    shop_phone: Optional[str] = Field(default=None, max_length=30)
    gstin: Optional[str] = Field(default=None, max_length=30)
    starting_price: Optional[float] = Field(default=None, ge=0)


class SettingsOut(BaseModel):
    id: int
    upi_id: Optional[str]
    payee_name: str
    google_review_link: Optional[str]
    shop_phone: Optional[str]
    gstin: Optional[str]
    starting_price: float = 1599.0

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Lens Types (dynamic storefront options)
# ---------------------------------------------------------------------------
class LensTypeBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = Field(default=None, max_length=250)
    price: float = Field(default=0.0, ge=0)
    is_active: bool = Field(default=True)
    sort_order: int = Field(default=0)


class LensTypeCreate(LensTypeBase):
    pass


class LensTypeUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    description: Optional[str] = Field(default=None, max_length=250)
    price: Optional[float] = Field(default=None, ge=0)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None


class LensTypeOut(LensTypeBase):
    id: int

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Promo Posters (Storefront advertisement carousel)
# ---------------------------------------------------------------------------
class PromoPosterUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    image_url: Optional[str] = None
    badge_text: Optional[str] = Field(default=None, max_length=80)
    subtitle: Optional[str] = Field(default=None, max_length=300)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None


class PromoPosterOut(BaseModel):
    id: int
    title: Optional[str] = None
    image_url: str
    badge_text: Optional[str] = None
    subtitle: Optional[str] = None
    is_active: bool = True
    sort_order: int = 0
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
