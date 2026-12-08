# Task Manager

A small full stack app: REST API with Node.js and SQLite, and a front end in plain HTML, CSS and JavaScript. No external dependencies.

## Features

- Register and log in (passwords hashed with scrypt, signed tokens that expire in 8 hours)
- Create, list, update and delete tasks
- Each user only sees their own tasks
- Input validation and automated API tests

## Run it

Requires Node.js 22.13 or newer.

```bash
npm start      # http://localhost:3000
npm test
```

Set `APP_SECRET` to keep sessions valid across restarts.

## API

| Method | Route | Body |
|---|---|---|
| POST | /api/register | `{ "email", "password" }` |
| POST | /api/login | `{ "email", "password" }` |
| GET | /api/tasks | |
| POST | /api/tasks | `{ "title" }` |
| PUT | /api/tasks/:id | `{ "title"?, "status"? }` |
| DELETE | /api/tasks/:id | |

Task routes need the header `Authorization: Bearer <token>`.

## En español

Gestor de tareas con registro, inicio de sesión y CRUD. Para ejecutarlo: `npm start` y abrir `http://localhost:3000`.

## Not included (learning demo)

Rate limiting, password recovery and HTTPS. Add them before using it in production.
