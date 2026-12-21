CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
	order_line_id serial PRIMARY KEY,
	order_id integer NOT NULL,
	order_date date NOT NULL,
	customer_name text NOT NULL,
	customer_email text NOT NULL,
	customer_city text NOT NULL,
	product_name text NOT NULL,
	product_category text NOT NULL,
	unit_price numeric(10,2) NOT NULL,
	quantity integer NOT NULL
);

INSERT INTO staging.flat_sales
	(order_id, order_date, customer_name, customer_email, customer_city, product_name, product_category, unit_price, quantity)
VALUES
	-- Order 1001: Fatima Baqir, two lines
	(1001, '2026-01-05', 'Fatima Baqir', 'fatima.baqir@example.com', 'Lahore', 'Notebook', 'Stationery', 2.50, 10),
	(1001, '2026-01-05', 'Fatima Baqir', 'fatima.baqir@example.com', 'Lahore', 'Pen', 'Stationery', 1.20, 20),

	-- Order 1002: Ali Hussain
	(1002, '2026-01-12', 'Ali Hussain', 'ali.hussain@example.com', 'Karachi', 'Desk Lamp', 'Electronics', 18.00, 2),

	-- Order 1003: Muhammad Qasim
	(1003, '2026-01-20', 'Muhammad Qasim', 'muhammad.qasim@example.com', 'Islamabad', 'USB Cable', 'Electronics', 6.50, 5),

	-- Order 1004: Fatima Baqir again, same customer, different order
	(1004, '2026-02-02', 'Fatima Baqir', 'fatima.baqir@example.com', 'Lahore', 'Backpack', 'Accessories', 25.00, 1),

	-- Order 1005: Hussain Akbar
	(1005, '2026-02-10', 'Hussain Akbar', 'hussain.akbar@example.com', 'Lahore', 'Water Bottle', 'Accessories', 8.00, 3),

	-- Order 1006: Baqir Mahdy, two lines
	(1006, '2026-02-18', 'Baqir Mahdy', 'baqir.mahdy@example.com', 'Karachi', 'Wireless Mouse', 'Electronics', 15.00, 1),
	(1006, '2026-02-18', 'Baqir Mahdy', 'baqir.mahdy@example.com', 'Karachi', 'Sticky Notes', 'Stationery', 3.00, 4),

	-- Order 1007: Qasim Ali
	(1007, '2026-03-01', 'Qasim Ali', 'qasim.ali@example.com', 'Faisalabad', 'Office Chair', 'Furniture', 95.00, 1),

	-- Order 1008: Ali Hussain again
	(1008, '2026-03-09', 'Ali Hussain', 'ali.hussain@example.com', 'Karachi', 'Desk Organizer', 'Furniture', 12.00, 2),

	-- Order 1009: Mahdy Hussain
	(1009, '2026-03-17', 'Mahdy Hussain', 'mahdy.hussain@example.com', 'Islamabad', 'Notebook', 'Stationery', 2.50, 15),

	-- Order 1010: Akbar Muhammad
	(1010, '2026-03-25', 'Akbar Muhammad', 'akbar.muhammad@example.com', 'Multan', 'Pen', 'Stationery', 1.20, 30),

	-- Order 1011: Muhammad Qasim again
	(1011, '2026-04-04', 'Muhammad Qasim', 'muhammad.qasim@example.com', 'Islamabad', 'Desk Lamp', 'Electronics', 18.00, 1),

	-- Order 1012: Fatima Baqir, THIRD order — same city every time
	(1012, '2026-04-14', 'Fatima Baqir', 'fatima.baqir@example.com', 'Lahore', 'USB Cable', 'Electronics', 6.50, 2),

	-- Order 1013: Hussain Akbar
	(1013, '2026-04-22', 'Hussain Akbar', 'hussain.akbar@example.com', 'Lahore', 'Backpack', 'Accessories', 25.00, 1),

	-- Order 1014: Baqir Mahdy
	(1014, '2026-05-02', 'Baqir Mahdy', 'baqir.mahdy@example.com', 'Karachi', 'Water Bottle', 'Accessories', 8.00, 2),

	-- Order 1015: Qasim Ali, two lines
	(1015, '2026-05-11', 'Qasim Ali', 'qasim.ali@example.com', 'Faisalabad', 'Wireless Mouse', 'Electronics', 15.00, 1),
	(1015, '2026-05-11', 'Qasim Ali', 'qasim.ali@example.com', 'Faisalabad', 'Sticky Notes', 'Stationery', 3.00, 6),

	-- Order 1016: Mahdy Hussain again
	(1016, '2026-06-03', 'Mahdy Hussain', 'mahdy.hussain@example.com', 'Islamabad', 'Office Chair', 'Furniture', 95.00, 1),

	-- Order 1017: Akbar Muhammad again
	(1017, '2026-06-19', 'Akbar Muhammad', 'akbar.muhammad@example.com', 'Multan', 'Desk Organizer', 'Furniture', 12.00, 1),

	-- Order 1018: Ali Hussain, third order
	(1018, '2026-07-02', 'Ali Hussain', 'ali.hussain@example.com', 'Karachi', 'Notebook', 'Stationery', 2.50, 12),

	-- Order 1019: Muhammad Qasim, third order
	(1019, '2026-07-21', 'Muhammad Qasim', 'muhammad.qasim@example.com', 'Islamabad', 'Pen', 'Stationery', 1.20, 25),

	-- Order 1020: Fatima Baqir, fourth order — our main example for the update anomaly later
	(1020, '2026-08-05', 'Fatima Baqir', 'fatima.baqir@example.com', 'Lahore', 'Desk Lamp', 'Electronics', 18.00, 1),

	-- Order 1021: Hussain Akbar, third order
	(1021, '2026-08-20', 'Hussain Akbar', 'hussain.akbar@example.com', 'Lahore', 'Wireless Mouse', 'Electronics', 15.00, 1),

	-- Order 1022: Baqir Mahdy, third order
	(1022, '2026-09-08', 'Baqir Mahdy', 'baqir.mahdy@example.com', 'Karachi', 'Office Chair', 'Furniture', 95.00, 1),

	-- Order 1023: Qasim Ali, third order
	(1023, '2026-09-27', 'Qasim Ali', 'qasim.ali@example.com', 'Faisalabad', 'Backpack', 'Accessories', 25.00, 2),

	-- Order 1024: Mahdy Hussain, third order
	(1024, '2026-10-14', 'Mahdy Hussain', 'mahdy.hussain@example.com', 'Islamabad', 'Water Bottle', 'Accessories', 8.00, 1),

	-- Order 1025: Akbar Muhammad, third order
	(1025, '2026-11-02', 'Akbar Muhammad', 'akbar.muhammad@example.com', 'Multan', 'USB Cable', 'Electronics', 6.50, 3),

	-- Order 1026: Ali Hussain, fourth order — his only line for this one
	(1026, '2026-11-19', 'Ali Hussain', 'ali.hussain@example.com', 'Karachi', 'Sticky Notes', 'Stationery', 3.00, 2),

	-- Order 1027: Muhammad Qasim, fourth order
	(1027, '2026-12-08', 'Muhammad Qasim', 'muhammad.qasim@example.com', 'Islamabad', 'Desk Organizer', 'Furniture', 12.00, 1),

	-- 1NF violation: these two rows cram several products into one cell instead of
	-- one row per product — this is the repeating-group problem 1NF forbids
	(1028, '2026-12-15', 'Hussain Akbar', 'hussain.akbar@example.com', 'Lahore', 'Notebook, Pen, Sticky Notes', 'Stationery', 6.70, 1),
	(1029, '2026-12-20', 'Qasim Ali', 'qasim.ali@example.com', 'Faisalabad', 'Desk Lamp, USB Cable', 'Electronics', 24.50, 1);