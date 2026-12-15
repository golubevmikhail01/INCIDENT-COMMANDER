-- Runs once, when the inventory-db container starts with an empty database.
-- Prices are in agorot (1 shekel = 100 agorot), whole numbers only.

CREATE TABLE products (
    id    TEXT    PRIMARY KEY,
    name  TEXT    NOT NULL,
    price INTEGER NOT NULL CHECK (price > 0),
    stock INTEGER NOT NULL CHECK (stock >= 0),  -- the database itself never allows a negative stock
    -- The supplier tops the stock up to this number (see src/restock.js).
    restock_to INTEGER NOT NULL DEFAULT 0 CHECK (restock_to >= 0)
);

-- One row per order. It remembers what was taken from the stock,
-- so a repeated /reserve or /release does not change the stock twice.
CREATE TABLE reservations (
    order_id   TEXT        PRIMARY KEY,
    product_id TEXT        NOT NULL REFERENCES products (id),
    qty        INTEGER     NOT NULL CHECK (qty > 0),
    status     TEXT        NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'released')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO products (id, name, price, stock) VALUES
    ('1001', 'Nike Air Zoom Pegasus 41 – Running Shoes',        54900,  2),
    ('1002', 'Adidas Ultraboost Light – Running Shoes',         69900,  1),
    ('1003', 'Puma Flyer Runner – Sports Sneakers',             24900,  5),
    ('1004', 'Nike Dri-FIT – Sports T-Shirt',                   14900, 10),
    ('1005', 'Adidas Essentials – Sports Pants',                19900, 23),
    ('1006', 'Under Armour HeatGear – Compression T-Shirt',     12900, 17),
    ('1007', 'Adidas Tiro – Sports Duffel Bag',                 17900,  4),
    ('1008', 'Nike Brasilia – Sports Backpack',                 19900,  1),
    ('1009', 'Garmin Forerunner 165 – GPS Running Watch',       99900,  7),
    ('1010', 'Xiaomi Smart Band 9 – Fitness Tracker',           17900, 27),
    ('1011', 'Wilson NBA DRV Pro – Basketball',                 17900, 33),
    ('1012', 'Adidas UEFA Champions League – Football',         12900,  5),
    ('1013', 'Mikasa V200W – Volleyball',                       34900, 14),
    ('1014', 'Wilson Federer – Tennis Racket',                  29900, 12),
    ('1015', 'Everlast Pro Style – Boxing Gloves',              19900,  2),
    ('1016', 'Reebok Training Mat – Fitness Yoga Mat',          11900, 37),
    ('1017', 'Adidas Training – Resistance Bands Set',           6900, 11),
    ('1018', 'Nike Speed Rope – Jump Rope',                      8900, 22),
    ('1019', 'LIVEUP – 5 kg Dumbbells (Pair)',                  15500, 16),
    ('1020', 'CamelBak Podium – 620 ml Sports Water Bottle',     8900,  3);

-- The supplier brings each product back to its starting stock.
UPDATE products SET restock_to = stock;
