import { Pool } from "pg";

const orgId = process.argv[2];
if (!orgId) {
	throw new Error("Usage: npm run seed:my-company -- <org_id>");
}
async function main() {
	const databaseUrl = process.env.DATABASE_URL;
	if (!databaseUrl) {
		throw new Error("DATABASE_URL is not set. Check your .dev.vars file.");
	}

	const pool = new Pool({ connectionString: databaseUrl });

	await pool.query(
		`INSERT INTO customers (org_id, name, email, city)
		 SELECT $1, name, email, city FROM customers WHERE org_id = 'demo'`,
		[orgId],
	);

	await pool.query(
		`INSERT INTO categories (org_id, name)
		 SELECT $1, name FROM categories WHERE org_id = 'demo'`,
		[orgId],
	);

	await pool.query(
		`INSERT INTO products (org_id, name, category_id, price)
		 SELECT $1, dp.name, myc.category_id, dp.price
		 FROM products dp
		 JOIN categories democ ON democ.org_id = 'demo' AND democ.category_id = dp.category_id
		 JOIN categories myc ON myc.org_id = $1 AND myc.name = democ.name
		 WHERE dp.org_id = 'demo'`,
		[orgId],
	);

	// orders: same "look it up by a natural key" trick as products, but
	// matching on the customer's email instead of a category's name.
	await pool.query(
		`INSERT INTO orders (org_id, order_id, customer_id, order_date)
		 SELECT $1, do_.order_id, myc.customer_id, do_.order_date
		 FROM orders do_
		 JOIN customers democ ON democ.org_id = 'demo' AND democ.customer_id = do_.customer_id
		 JOIN customers myc ON myc.org_id = $1 AND myc.email = democ.email
		 WHERE do_.org_id = 'demo'`,
		[orgId],
	);

	// order_items: needs both the new order_id (copied as-is, since we just
	// inserted orders with the same order_id values) and the new product_id
	// (looked up by product name, same trick again).
	await pool.query(
		`INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
		 SELECT $1, doi.order_id, myp.product_id, doi.quantity, doi.unit_price
		 FROM order_items doi
		 JOIN products demop ON demop.org_id = 'demo' AND demop.product_id = doi.product_id
		 JOIN products myp ON myp.org_id = $1 AND myp.name = demop.name
		 WHERE doi.org_id = 'demo'`,
		[orgId],
	);

	console.log(`Seeded company ${orgId} with the demo company's sample data.`);

	await pool.end();
}

main();