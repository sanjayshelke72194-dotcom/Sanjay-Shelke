from sqlalchemy.orm import Session

from database import Base, SessionLocal, engine
from models import LensType, Product, Settings

SEED_PRODUCTS = [
    {
        "name": "Apex Titanium Rimless Frame",
        "category": "Eyeglasses",
        "shape": "Rectangle",
        "price": 2499.0,
        "stock": 18,
        "image_url": "https://placehold.co/600x400/f1f5f9/0f172a?text=Apex+Titanium+Rectangle",
    },
    {
        "name": "Velvet Tortoise Acetate Frame",
        "category": "Eyeglasses",
        "shape": "Cat-Eye",
        "price": 1799.0,
        "stock": 14,
        "image_url": "https://placehold.co/600x400/fef3c7/78350f?text=Velvet+Tortoise+Cat-Eye",
    },
    {
        "name": "Heritage Round Metal Eyeglasses",
        "category": "Eyeglasses",
        "shape": "Round",
        "price": 1599.0,
        "stock": 22,
        "image_url": "https://placehold.co/600x400/e2e8f0/1e293b?text=Heritage+Round+Metal",
    },
    {
        "name": "Solara Polarized Aviator",
        "category": "Sunglasses",
        "shape": "Aviator",
        "price": 2199.0,
        "stock": 15,
        "image_url": "https://placehold.co/600x400/0f172a/f8fafc?text=Solara+Polarized+Aviator",
    },
    {
        "name": "JetStream Classic Wayfarer Shades",
        "category": "Sunglasses",
        "shape": "Wayfarer",
        "price": 1899.0,
        "stock": 20,
        "image_url": "https://placehold.co/600x400/1e293b/e2e8f0?text=JetStream+Wayfarer",
    },
    {
        "name": "AquaComfort Daily Silicone (Pack of 30)",
        "category": "Contact Lenses",
        "shape": "Spherical",
        "price": 1299.0,
        "stock": 40,
        "image_url": "https://placehold.co/600x400/cffafe/155e75?text=AquaComfort+Daily+Lens",
    },
    {
        "name": "ClearSight Monthly Toric (Pack of 6)",
        "category": "Contact Lenses",
        "shape": "Toric",
        "price": 1650.0,
        "stock": 25,
        "image_url": "https://placehold.co/600x400/dbeafe/1e40af?text=ClearSight+Monthly+Toric",
    },
    {
        "name": "ScreenShield Matte Blue-Cut",
        "category": "Blue-Light Glasses",
        "shape": "Square",
        "price": 1299.0,
        "stock": 30,
        "image_url": "https://placehold.co/600x400/e0e7ff/312e81?text=ScreenShield+Blue-Cut",
    },
    {
        "name": "FocusPro Zero-Power Hexagonal",
        "category": "Blue-Light Glasses",
        "shape": "Hexagonal",
        "price": 1499.0,
        "stock": 16,
        "image_url": "https://placehold.co/600x400/ede9fe/4c1d95?text=FocusPro+Hexagonal",
    },
    {
        "name": "FlexiKids TR90 Unbreakable Frame",
        "category": "Kids Frames",
        "shape": "Oval",
        "price": 899.0,
        "stock": 24,
        "image_url": "https://placehold.co/600x400/dcfce7/166534?text=FlexiKids+TR90+Oval",
    },
]

DEFAULT_SETTINGS = {
    "upi_id": "lenscare.ahilyanagar@upi",
    "payee_name": "LENSCARE Optical",
    "google_review_link": "https://g.page/r/lenscare-optical-ahilyanagar/review",
    "shop_phone": "+91 98220 00000",
    "gstin": "27AABCL1234F1Z5",
    "starting_price": 1599.0,
}

DEFAULT_LENS_TYPES = [
    {"name": "Single Vision", "description": "Everyday distance or reading", "price": 400.0, "is_active": True, "sort_order": 1},
    {"name": "Bifocal", "description": "Near + far dual zone", "price": 900.0, "is_active": True, "sort_order": 2},
    {"name": "Progressive", "description": "Seamless no-line multifocal", "price": 1800.0, "is_active": True, "sort_order": 3},
    {"name": "Anti-Glare", "description": "Crisp night & screen clarity", "price": 600.0, "is_active": True, "sort_order": 4},
    {"name": "Blue Cut", "description": "Blocks digital blue light", "price": 800.0, "is_active": True, "sort_order": 5},
    {"name": "Frame Only", "description": "Demo lenses / bring own Rx", "price": 0.0, "is_active": True, "sort_order": 6},
]


def seed_database(db: Session) -> dict:
    """Seed initial optical products, settings, and lens types if tables are empty."""
    seeded = {"products": 0, "settings": 0, "lens_types": 0}

    if db.query(Product).first() is None:
        db.add_all([Product(**item) for item in SEED_PRODUCTS])
        seeded["products"] = len(SEED_PRODUCTS)

    if db.query(Settings).first() is None:
        db.add(Settings(**DEFAULT_SETTINGS))
        seeded["settings"] = 1

    if db.query(LensType).first() is None:
        db.add_all([LensType(**item) for item in DEFAULT_LENS_TYPES])
        seeded["lens_types"] = len(DEFAULT_LENS_TYPES)

    if seeded["products"] or seeded["settings"] or seeded["lens_types"]:
        db.commit()

    return seeded


if __name__ == "__main__":
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    try:
        result = seed_database(session)
        print(f"Seed complete: {result}")
    finally:
        session.close()
