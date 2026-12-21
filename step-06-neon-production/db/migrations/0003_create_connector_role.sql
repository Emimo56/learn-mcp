CREATE ROLE step06_connector WITH LOGIN NOBYPASSRLS;
GRANT CONNECT ON DATABASE neondb TO step06_connector;
GRANT USAGE ON SCHEMA public TO step06_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, categories, products, orders, order_items TO step06_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO step06_connector;
REVOKE TRUNCATE ON customers, categories, products, orders, order_items FROM step06_connector;
