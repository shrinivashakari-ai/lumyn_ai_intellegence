import sys
import os

# Add backend to sys.path
sys.path.append(os.path.join(os.getcwd(), 'backend'))

from app.database.session import SessionLocal
from app.models.user_model import User, UserPermission
from app.models.floor import Floor

def inspect_permissions():
    db = SessionLocal()
    try:
        users = db.query(User).all()
        print(f"Total users: {len(users)}")
        for user in users:
            print(f"User ID: {user.id}, Name: {user.name}, Role: {user.role}, Active: {user.is_active}")
            permissions = db.query(UserPermission).filter(UserPermission.user_id == user.id).all()
            print(f"  Permissions count: {len(permissions)}")
            for p in permissions:
                print(f"    Floor ID: {p.floor_id}, Type: {p.permission_type}")
        
        floors = db.query(Floor).all()
        print(f"\nTotal floors: {len(floors)}")
        for floor in floors:
            print(f"Floor ID: {floor.id}, Name: {floor.name}")
            
    finally:
        db.close()

if __name__ == "__main__":
    inspect_permissions()
