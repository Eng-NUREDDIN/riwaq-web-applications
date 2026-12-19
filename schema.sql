CREATE TABLE IF NOT EXISTS users(name text PRIMARY KEY,hash text NOT NULL,role text NOT NULL,email text NOT NULL);
CREATE TABLE IF NOT EXISTS products(id uuid PRIMARY KEY,name text NOT NULL,category text NOT NULL,image bytea NOT NULL,version integer DEFAULT 1,created timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS orders(id uuid PRIMARY KEY,owner text NOT NULL REFERENCES users(name),items jsonb NOT NULL,status text NOT NULL DEFAULT 'pending',created timestamptz DEFAULT now());
CREATE INDEX IF NOT EXISTS orders_owner_time ON orders(owner,created DESC);
CREATE TABLE IF NOT EXISTS events(id uuid PRIMARY KEY,payload jsonb NOT NULL,created timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS delivered(id uuid PRIMARY KEY,worker text,created timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS pending(id uuid PRIMARY KEY,created timestamptz DEFAULT now());
