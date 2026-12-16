-- project 1:1 receipt_book 1:n receipt
CREATE TABLE project (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  expires_at  DATE NOT NULL,
  created_at  TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE receipt_book (
  id          SERIAL PRIMARY KEY,
  project_id  INT NOT NULL UNIQUE REFERENCES project(id),
  next_number INT NOT NULL DEFAULT 1
);

CREATE TABLE receipt (
  id              SERIAL PRIMARY KEY,
  receipt_book_id INT NOT NULL REFERENCES receipt_book(id),
  number          INT NOT NULL,
  payer_name      TEXT NOT NULL,
  amount          NUMERIC(12, 2) NOT NULL,
  issued_at       TIMESTAMP NOT NULL DEFAULT now()
);
