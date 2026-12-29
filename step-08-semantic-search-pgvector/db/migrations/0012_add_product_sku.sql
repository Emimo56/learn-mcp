ALTER TABLE products ADD COLUMN sku text;

UPDATE products SET sku = 'SKU-1001-A' WHERE name = 'Desk Organizer';
UPDATE products SET sku = 'SKU-2042-C' WHERE name = 'Office Chair';
UPDATE products SET sku = 'SKU-3087-B' WHERE name = 'Desk Lamp';
UPDATE products SET sku = 'SKU-4471-B' WHERE name = 'USB Cable';
UPDATE products SET sku = 'SKU-5519-A' WHERE name = 'Wireless Mouse';
UPDATE products SET sku = 'SKU-6203-D' WHERE name = 'Backpack';
UPDATE products SET sku = 'SKU-7788-A' WHERE name = 'Water Bottle';
UPDATE products SET sku = 'SKU-8842-C' WHERE name = 'Notebook';
UPDATE products SET sku = 'SKU-9915-B' WHERE name = 'Pen';
UPDATE products SET sku = 'SKU-1023-E' WHERE name = 'Sticky Notes';