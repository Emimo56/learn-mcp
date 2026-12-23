CREATE TABLE customers (
     org_id text NOT NULL,
     customer_id bigserial NOT NULL,
     name text NOT NULL, 
     email text NOT NULL, 
     city text NOT NULL, 
     PRIMARY KEY(org_id, customer_id),
     UNIQUE(org_id, email)
);
CREATE TABLE categories (
	org_id text NOT NULL,
	category_id bigserial NOT NULL,
	name text NOT NULL,
	PRIMARY KEY (org_id, category_id),
	UNIQUE (org_id, name)
);

CREATE TABLE products(
     org_id text NOT NULL,
     name text NOT NULL,
     category_id bigint  NOT NULL,
     product_id bigserial NOT NULL,
     price numeric(10,2) NOT NULL,
     PRIMARY KEY (org_id, product_id),
     FOREIGN KEY (org_id, category_id)
     REFERENCES categories (org_id, category_id)
);

CREATE TABLE orders(
     org_id text NOT NULL,
     order_id bigserial NOT NULL,
     order_date date NOT NULL,
     customer_id bigint  NOT NULL,
     PRIMARY KEY (org_id, order_id),
     FOREIGN KEY (org_id, customer_id)
     REFERENCES customers (org_id, customer_id)
);
CREATE TABLE order_items (
     org_id text NOT NULL, 
     order_id bigint  NOT NULL,
     product_id bigint  NOT NULL,
     unit_price numeric(10,2) NOT NULL,
     quantity integer NOT NULL,
     PRIMARY KEY (org_id, order_id,product_id),
     FOREIGN KEY (org_id, order_id) REFERENCES orders (org_id, order_id),
     FOREIGN KEY (org_id, product_id) REFERENCES products (org_id, product_id)
);


-- Fix the update anomaly we deliberately created earlier (order 1020 was set
-- to 'Karachi' while Fatima's other orders still say 'Lahore'). Before we
-- dedupe customers by (name, email, city), every row must agree on her real
-- city, or she'd be split into two different customer rows by mistake.
UPDATE staging.flat_sales SET customer_city = 'Lahore' WHERE customer_email = 'fatima.baqir@example.com';

INSERT INTO customers (org_id, name, email, city)
SELECT DISTINCT 'demo', customer_name, customer_email, customer_city
FROM staging.flat_sales;

INSERT INTO categories (org_id, name)
SELECT DISTINCT 'demo', product_category
FROM staging.flat_sales;

INSERT INTO products (org_id, name, category_id, price)
SELECT DISTINCT 'demo', f.product_name, c.category_id, f.unit_price
FROM staging.flat_sales f
JOIN categories c ON c.org_id = 'demo' AND c.name = f.product_category
WHERE f.product_name NOT LIKE '%,%';

INSERT INTO orders (org_id, order_id, customer_id, order_date)
SELECT 'demo', f.order_id, cu.customer_id, f.order_date
FROM (SELECT DISTINCT order_id, order_date, customer_email FROM staging.flat_sales WHERE product_name NOT LIKE '%,%') f
JOIN customers cu ON cu.org_id = 'demo' AND cu.email = f.customer_email;

INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
SELECT 'demo', f.order_id, p.product_id, f.quantity, f.unit_price
FROM staging.flat_sales f
JOIN products p ON p.org_id = 'demo' AND p.name = f.product_name
	AND p.price = f.unit_price
WHERE f.product_name NOT LIKE '%,%';




















