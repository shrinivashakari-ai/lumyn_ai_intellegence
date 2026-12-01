import sys
import os

# Add backend to sys.path
sys.path.append(os.path.join(os.getcwd(), 'backend'))

from app.database.session import SessionLocal
from app.models.user_model import User
from sqlalchemy import func

def count_users():
    db = SessionLocal()
    try:
        counts = db.query(User.role, func.count(User.id)).group_by(User.role).all()
        print("User counts by role:")
        for role, count in counts:
            print(f"  {role}: {count}")
            
        all_users = db.query(User).all()
        for u in all_users:
            print(f"ID: {u.id}, Name: {u.name}, Role: {u.role}, Active: {u.is_active}")
            
    finally:
        db.close()

if __name__ == "__main__":
    count_users()
