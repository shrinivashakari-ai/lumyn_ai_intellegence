import sys
import os

# Add backend to sys.path
sys.path.append(os.path.join(os.getcwd(), 'backend'))

from app.database.session import SessionLocal
from sqlalchemy import text

def check_table_content():
    db = SessionLocal()
    try:
        result = db.execute(text("SELECT count(*) FROM user_permissions")).scalar()
        print(f"Total rows in user_permissions: {result}")
        
        rows = db.execute(text("SELECT * FROM user_permissions")).all()
        for row in rows:
            print(row)
            
    finally:
        db.close()

if __name__ == "__main__":
    check_table_content()
