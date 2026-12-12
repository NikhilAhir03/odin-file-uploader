# Cubby: File Uploader

A small personal file storage app, built for the
[File Uploader project](https://www.theodinproject.com/lessons/nodejs-file-uploader)
in The Odin Project's NodeJS course.

Users sign up, upload files, keep them in folders, and can share a folder with
anyone through a link that stops working after a chosen number of days.

## Features

- **Accounts**: sign up, log in and log out with Passport's local strategy.
  Passwords are hashed with bcrypt, and sessions are stored in the database
  with the Prisma session store, so they survive server restarts.
- **Folders**: create, open, rename and delete folders. Deleting a folder also
  deletes the files inside it.
- **Uploads**: upload one file at a time into a folder or into "My files".
  - Files can be up to 10 MB.
  - Allowed types: JPG, PNG, GIF, WEBP, PDF, TXT, MD, CSV, DOCX, XLSX, PPTX,
    ZIP, MP3 and MP4.
  - The first bytes of each file are checked, so a renamed file (for example a
    text file called `photo.png`) is rejected. Empty files are rejected too.
- **File details**: each file has a page showing its name, size, type, upload
  time and folder, with buttons to download it, move it to another folder or
  delete it.
- **Cloud storage**: when Supabase settings are present, files are uploaded to a
  private Supabase Storage bucket. Otherwise they are saved in a local `uploads`
  folder.
- **Sharing (extra credit)**: create a link to a folder that works for 1, 3, 7,
  10 or 30 days. Anyone with the link can see and download that folder's files
  without an account. Links can be turned off at any time, and expired links
  show an "expired" page.

## Built with

Node.js, Express 5, EJS, PostgreSQL with Prisma ORM, Passport, express-session
with the Prisma session store, Multer, express-validator and Supabase Storage.
Tests use Node's built-in test runner and Supertest.

## Getting started

You need Node.js 22.12 or newer and PostgreSQL.

```bash
git clone https://github.com/NikhilAhir03/odin-file-uploader.git
cd odin-file-uploader
npm install
```

Create a database, for example with `createdb file_uploader`, then copy the
example settings and fill them in:

```bash
cp .env.example .env
```

| Setting | What it is |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `SESSION_SECRET` | A long random string used to sign session cookies |
| `BASE_URL` | Optional. The app's public address, used to build share links |
| `SUPABASE_URL`, `SUPABASE_KEY`, `SUPABASE_BUCKET` | Optional. Supabase Storage settings (see below) |
| `UPLOAD_DIR` | Optional. Where files are saved when Supabase isn't set up. Defaults to `uploads` |

Create the tables, generate the Prisma client and start the app:

```bash
npx prisma migrate dev
npx prisma generate
npm run dev
```

Then open http://localhost:3000.

## Tests

The tests sign up users, upload files, share folders and check that users can't
reach each other's files. They delete all data first, so they only run against
a database whose name contains `test`:

```bash
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/cubby_test npx prisma migrate deploy
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/cubby_test npm test
```

GitHub Actions runs the migrations and the tests on every push.

## Storing files in Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Under **Storage**, create a bucket named `files` and leave it **private**.
3. Under **Project Settings > API Keys**, copy your project URL and a secret
   (service role) key. Keep this key on the server only.
4. Add `SUPABASE_URL`, `SUPABASE_KEY` and `SUPABASE_BUCKET=files` to `.env`, then
   restart the app.

The database stores each file's path in the bucket. Because the bucket is
private, a download asks Supabase for a signed link that is valid for 60
seconds and sends the browser there. Files are never publicly reachable.

## Routes

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/` | Landing page, or "My files" when logged in |
| GET, POST | `/sign-up`, `/log-in` | Account forms |
| POST | `/log-out` | Log out |
| POST | `/folders` | Create a folder |
| GET | `/folders/:id` | Folder page with its files and share links |
| GET, POST | `/folders/:id/edit` | Rename a folder |
| POST | `/folders/:id/delete` | Delete a folder and its files |
| POST | `/folders/:id/share` | Create a share link |
| POST | `/folders/:id/share/:linkId/delete` | Turn off a share link |
| POST | `/files` | Upload a file |
| GET | `/files/:id` | File details |
| GET | `/files/:id/download` | Download a file |
| POST | `/files/:id/move` | Move a file to another folder |
| POST | `/files/:id/delete` | Delete a file |
| GET | `/share/:linkId` | Public view of a shared folder |
| GET | `/share/:linkId/files/:fileId/download` | Download a shared file |

## Project structure

```
server.js           Starts the server
app.js              Express setup: sessions, Passport, routes, error pages
prisma/             Prisma schema and migrations
lib/prisma.js       Prisma client
db/queries.js       Database queries
config/             Login strategy, session store and upload settings
storage/            Local disk and Supabase Storage options
controllers/        Route handlers
routes/             Routers for accounts, folders, files and share links
views/              EJS templates
public/             Stylesheet and icon
tests/              Tests for the routes
```
