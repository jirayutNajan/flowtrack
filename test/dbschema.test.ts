import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectFormat, maybeSchemaFile, parseSchema, type DbTable } from '../src/core/dbschema.js';
import { scanSchema } from '../src/core/dbscan.js';
import { demoCopy, tmpRepo } from './helpers.js';

const parse = (files: Record<string, string>) => parseSchema(Object.entries(files).map(([file, text]) => ({ file, text })));
/** "name type pk|notNull|unique|->table.column" per column. */
const cols = (t: DbTable | undefined) =>
  t?.columns.map((c) =>
    [c.name, c.type, c.pk && 'pk', c.notNull && 'notNull', c.unique && 'unique', c.references && `->${c.references.table}${c.references.column ? `.${c.references.column}` : ''}`].filter(Boolean).join(' '),
  );
const table = (s: ReturnType<typeof parse>, name: string) => s.tables.find((t) => t.name === name);

describe('SQL', () => {
  it('reads columns, keys and references, ignoring comments', () => {
    const s = parse({
      'db/schema.sql': `-- CREATE TABLE fake (id int);
CREATE TABLE IF NOT EXISTS "public"."users" (
  id BIGSERIAL PRIMARY KEY, -- the id, really
  email varchar(255) NOT NULL UNIQUE,
  role text DEFAULT 'a,b(c' NOT NULL,
  key int,
  price NUMERIC(12, 2)
);
CREATE TABLE \`order_items\` (
  order_id int NOT NULL,
  user_id bigint,
  tags text[],
  PRIMARY KEY (order_id, user_id),
  KEY idx_user (user_id),
  CONSTRAINT fk FOREIGN KEY (user_id) REFERENCES public.users (id) ON DELETE CASCADE
);`,
    });
    expect(s.tables.map((t) => t.name)).toEqual(['order_items', 'users']);
    expect(cols(table(s, 'users'))).toEqual(['id BIGSERIAL pk', 'email varchar(255) notNull unique', 'role text notNull', 'key int', 'price NUMERIC(12, 2)']);
    expect(cols(table(s, 'order_items'))).toEqual(['order_id int pk', 'user_id bigint pk ->users.id', 'tags text[]']);
    expect(table(s, 'users')!.lines).toEqual([2, 8]);
  });

  it('applies migrations in order and skips the down half', () => {
    const s = parse({
      'm/001.sql': '-- +goose Up\nCREATE TABLE a (id int PRIMARY KEY, old text, n int);\nCREATE TABLE gone (id int);\n-- +goose Down\nDROP TABLE a;',
      'm/002.sql': `ALTER TABLE a ADD COLUMN b_id int NOT NULL, DROP COLUMN old, ALTER COLUMN n TYPE numeric(10,2);
ALTER TABLE ONLY a ADD CONSTRAINT fk FOREIGN KEY (b_id) REFERENCES b(id);
ALTER TABLE a RENAME COLUMN n TO total;
DROP TABLE IF EXISTS gone;`,
    });
    expect(s.tables.map((t) => t.name)).toEqual(['a']);
    expect(cols(s.tables[0])).toEqual(['id int pk', 'total numeric(10,2)', 'b_id int notNull ->b.id']);
    expect(maybeSchemaFile('m/002.down.sql')).toBe(false);
  });
});

describe('ORM schemas', () => {
  it('Prisma: maps names, relations across files; its migrations are not read twice', () => {
    const s = parse({
      'prisma/schema.prisma': `generator client { provider = "prisma-client-js" }
enum Role { USER ADMIN }
model User {
  id      String  @id @default(uuid())
  email   String  @unique
  role    Role    @default(USER)
  bio     String? // optional
  posts   Post[]
  @@map("users")
}`,
      'prisma/post.prisma': `model Post {
  id       Int  @id
  authorId String @map("author_id")
  author   User @relation(fields: [authorId], references: [id], onDelete: Cascade)
  tags     String[]
}`,
      'prisma/migrations/20240101_init/migration.sql': 'CREATE TABLE "old_table" (id int);',
    });
    expect(s.tables.map((t) => [t.name, t.model])).toEqual([
      ['Post', undefined],
      ['users', 'User'],
    ]);
    expect(cols(table(s, 'users'))).toEqual(['id String pk', 'email String notNull unique', 'role Role notNull', 'bio String']);
    expect(cols(table(s, 'Post'))).toEqual(['id Int pk', 'author_id String notNull ->users.id', 'tags String[] notNull']);
    expect(s.sources.map((x) => x.file)).toEqual(['prisma/post.prisma', 'prisma/schema.prisma']);
  });

  it('Drizzle', () => {
    const s = parse({
      'src/schema.ts': `import { pgTable, serial, varchar, integer } from 'drizzle-orm/pg-core';
export const users = pgTable('users', { id: serial('id').primaryKey(), name: varchar('full_name', { length: 256 }).notNull() });
export const posts = pgTable("posts", {
  id: serial().primaryKey(),
  authorId: integer('author_id').references(() => users.id, { onDelete: 'cascade' }),
}, (t) => [index('x').on(t.authorId)]);`,
    });
    expect(cols(table(s, 'users'))).toEqual(['id serial pk', 'full_name varchar notNull']);
    expect(cols(table(s, 'posts'))).toEqual(['id serial pk', 'author_id integer ->users.id']);
  });

  it('TypeORM', () => {
    const s = parse({
      'src/user.entity.ts': `import { Entity, Column } from 'typeorm';
@Entity({ name: 'app_users' })
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;
  @Column({ type: 'varchar', length: 100, unique: true })
  email!: string;
  @Column({ nullable: true, name: 'nick_name' }) nick?: string;
  @OneToMany(() => Post, (p) => p.author)
  posts: Post[];
  greet() { return { a: 1 }; }
  @CreateDateColumn()
  createdAt: Date;
}`,
      'src/post.entity.ts': `import { Entity } from 'typeorm';
@Entity()
export class BlogPost {
  @PrimaryGeneratedColumn() id: number;
  @ManyToOne(() => User, (u) => u.posts, { nullable: false })
  @JoinColumn({ name: 'author_id' })
  author: User;
}`,
    });
    expect(cols(table(s, 'app_users'))).toEqual(['id uuid pk', 'email varchar notNull unique', 'nick_name string', 'createdAt Date notNull']);
    expect(cols(table(s, 'blog_post'))).toEqual(['id number pk', 'author_id fk notNull ->app_users.id']);
  });

  it('Django and SQLAlchemy', () => {
    const s = parse({
      'shop/models.py': `from django.db import models

class Base(models.Model):
    class Meta:
        abstract = True

class Customer(Base):
    """It's a customer."""
    name = models.CharField(
        max_length=100,
    )
    email = models.EmailField(unique=True, null=True)

class Order(models.Model):
    customer = models.ForeignKey(Customer, on_delete=models.CASCADE)
    tags = models.ManyToManyField('Tag')

    class Meta:
        db_table = "orders"
`,
      'app/db.py': `from sqlalchemy.orm import Mapped, mapped_column
class Account(Base):
    __tablename__ = "account"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("shop_customer.id"))
    nick: Mapped[str | None]
    total = Column(Numeric(10, 2), nullable=False)
`,
    });
    expect(cols(table(s, 'shop_customer'))).toEqual(['id AutoField pk', 'name CharField notNull', 'email EmailField unique']);
    expect(cols(table(s, 'orders'))).toEqual(['id AutoField pk', 'customer_id ForeignKey notNull ->shop_customer']);
    expect(cols(table(s, 'account'))).toEqual(['id int pk', 'owner_id int notNull ->shop_customer.id', 'nick str | None', 'total Numeric(10, 2) notNull']);
  });

  it('Rails schema.rb and Laravel migrations', () => {
    const s = parse({
      'db/schema.rb': `ActiveRecord::Schema[7.1].define(version: 1) do
  create_table "companies", force: :cascade do |t|
    t.string "name", null: false
  end
  create_table "people", id: :uuid, force: :cascade do |t|
    t.bigint "company_id"
    t.index ["company_id"], name: "i"
  end
  add_foreign_key "people", "companies"
end`,
      'database/migrations/001_create.php': `<?php
return new class extends Migration {
  public function up(): void {
    Schema::create('invoices', function (Blueprint $table) {
      $table->id();
      $table->foreignId('user_id')->constrained();
      $table->string('number', 20)->unique();
      $table->timestamps();
    });
  }
  public function down(): void { Schema::dropIfExists('invoices'); }
};`,
      'database/migrations/002_alter.php': `<?php
Schema::table('invoices', function (Blueprint $table) { $table->text('memo')->nullable(); $table->dropColumn('number'); });`,
    });
    expect(cols(table(s, 'people'))).toEqual(['id uuid pk', 'company_id bigint ->companies']);
    expect(cols(table(s, 'companies'))).toEqual(['id bigint pk', 'name string notNull']);
    expect(cols(table(s, 'invoices'))).toEqual(['id bigint pk', 'user_id bigint notNull ->users.id', 'created_at timestamp', 'updated_at timestamp', 'memo text']);
  });

  it('DBML (dbdiagram)', () => {
    const s = parse({
      'docs/db.dbml': `Table users as U {
  id integer [primary key]
  name varchar(50) [not null, note: 'full, name']
  indexes {
    (id, name) [unique]
  }
  Note: 'people'
}
Table posts {
  id int [pk]
  user_id int [ref: > U.id]
  editor_id int
}
Ref: posts.editor_id > users.id`,
    });
    expect(cols(table(s, 'users'))).toEqual(['id integer pk', 'name varchar(50) notNull']);
    expect(cols(table(s, 'posts'))).toEqual(['id int pk', 'user_id int ->users.id', 'editor_id int ->users.id']);
  });
});

describe('finding schema files', () => {
  it('ignores tests, unrelated code and broken input', () => {
    expect(maybeSchemaFile('src/a.test.ts')).toBe(false);
    expect(maybeSchemaFile('src/schema.ts')).toBe(true);
    expect(detectFormat({ file: 'src/ui.ts', text: 'const table = createTable("x", {})' })).toBeNull();
    expect(parse({ 'a.sql': 'CREATE TABLE broken (id int', 'b.prisma': 'model X {', 'c.dbml': 'Table t {' }).tables).toEqual([]);
  });

  it('scans the repo, follows edits, and can be limited in config.yaml', () => {
    const demo = scanSchema(demoCopy());
    expect(demo.tables.map((t) => t.name)).toEqual(['project', 'receipt', 'receipt_book']);

    const store = tmpRepo({ 'a/one.sql': 'CREATE TABLE one (id int);', 'b/two.sql': 'CREATE TABLE two (id int);' });
    expect(scanSchema(store).tables.map((t) => t.name)).toEqual(['one', 'two']);
    writeFileSync(join(store.root, 'a/one.sql'), 'CREATE TABLE one_renamed (id int);');
    mkdirSync(join(store.root, 'node_modules'));
    writeFileSync(join(store.root, 'node_modules/x.sql'), 'CREATE TABLE dep (id int);');
    expect(scanSchema(store).tables.map((t) => t.name)).toEqual(['one_renamed', 'two']);
    store.saveConfig({ schema: ['b'] });
    expect(scanSchema(store).tables.map((t) => t.name)).toEqual(['two']);
  });
});
