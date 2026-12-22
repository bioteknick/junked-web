# Junked.AI

Turn a long chat history into a short set of decisions, requirements and open tasks. Each proposal keeps a reference to the source message. Review the wording, reject noise and export what you want to carry into a new conversation.

[Open the hosted workspace](https://junked-ai.tkdboy555.chatgpt.site/)

## How it works

1. Sign in and choose a JSON export from ChatGPT or Claude. Give the source account and project distinct labels. A worker streams the file, fingerprints it and saves acknowledged batches. After pausing, select the same file with the same labels to resume.
2. Search your history, select conversations and run a cleanup. Explicit lines beginning with “Decision:”, “Requirement:” and “Todo:” produce reviewable records. Duplicate detection and competing decisions help surface inconsistent notes. The rules do not call a language model.
3. Inspect the source, edit proposals and approve the records you need. Keep a version in the library or download Markdown or JSON. Changes stay in your workspace. The application has no write access to provider histories.

## Run the tests

Use Node 24.15 or newer and npm. Run `npm ci` and `npm test`. With no settings, the build uses a reserved test origin. Tests exercise the UI with an isolated transport and run both migrations in a temporary PostgreSQL engine. They check cross-user separation, authorization, revisions, resumable batches and exports. They do not sign in to a live account.

## Run a separate instance

1. Create a Supabase project you control. Apply the two SQL files under `supabase/migrations` in timestamp order to an empty project. Keep row-level security enabled. Do not expose database passwords, server keys or administrative keys to the client.
2. Enable the desired Auth providers and allow your exact callback origins, including the trailing slash, in Supabase Auth. For the local preview use `http://127.0.0.1:5381/`. Configure email delivery for external users before inviting them. Google login requires a Google OAuth client configured at Supabase.
3. Set `JUNKED_SUPABASE_URL` to the HTTPS origin without a trailing slash and `JUNKED_SUPABASE_PUBLISHABLE_KEY` to a browser publishable key beginning with `sb_publishable_` in the build environment. Run `npm run dev` or use `npm run build` and serve the contents of `dist/` over HTTPS. Check the final URL for sign-in and password recovery.
4. Before accepting uploads, test two separate accounts with fictitious data. Check import, reload, export, sign-out and isolation. Set quotas and retention practices for your deployment.

## Scope and privacy

Parsing happens in the browser. Imported text and workspace data are saved to the configured Supabase project. Use material you have permission to process and remove secrets before import. Each JSON record must be smaller than 64 MiB. Database capacity and browser memory still apply. Start with a small export.

This is the web edition of an independent project developed by Nicolas Silva with AI-assisted tools. The desktop workflow editor, personal datasets and deployment configuration are separate.
