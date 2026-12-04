# Ain't got no cream

A shared meal planner for picking a date, collecting pre-orders, adding restaurant expenses and splitting the bill. An event code and password give the whole group equal access. Invite links carry the event code, and participants use their names without creating accounts.

## Run locally

Install Node.js 22.13 or later and run:

```sh
npm ci
```

Use either a hosted Supabase project or the local Supabase stack.

- **Hosted Supabase.** Create a project and apply [the migration](supabase/migrations/202612040001_events.sql) in the project’s SQL Editor. For a CLI workflow, use `supabase link --project-ref YOUR_PROJECT_REF` and `supabase db push`.
- **Local Supabase.** Start Docker and run `supabase start` from this directory with the Supabase CLI. The repository includes its local configuration and migration. Use the API URL and server service-role key shown by `supabase status`.

Copy `.env.example` to `.env.local` and set these variables:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | Supabase project API URL. For the local stack, use `http://127.0.0.1:54321`. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server service-role key for that project. Keep it in server environment settings. |
| `EVENT_SESSION_SECRET` | Independent random signing secret of at least 32 characters. |
| `CRON_SECRET` | Independent random secret of at least 32 characters for scheduled cleanup. |

Run this command once for each secret:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Run `npm run dev` and open [the local app](http://localhost:3000). The migration creates the private `event-menus` Storage bucket and denies direct access to application tables for the public API roles. The app uses server-side session cookies and 60-second links to original files. In development, HTTP cookies work on loopback. Use HTTPS when serving the app to others.

To try the interface before setting up Supabase, run `npm run build` followed by `npm run preview`. This uses an isolated PostgreSQL test database and temporary file storage. Preview entries disappear when it stops.

## Deploy through GitHub and Vercel

1. Push the project to a GitHub repository. Keep the repository private if the supplied voice clip or menu source should stay within the group.
2. Import it in Vercel as a Next.js project. Select Node.js 22 or newer and use the standard install and build commands.
3. Apply the Supabase migration and add the four environment variables to the Vercel project. For preview environments, use a separate Supabase project when preview data should be isolated.
4. Deploy and test event creation and joining, original menu access and a restaurant export. Visitors to the deployed landing page can retrieve the bundled intro audio. Confirm the intended audience through your Vercel hosting settings before granting access to the URL.

The daily production Vercel Cron calls `/api/cleanup` with `CRON_SECRET`. Once an event reaches six calendar months since its last saved change, the job revokes access and removes its private menu files and database records. Opening or joining an event does not extend its lifetime. An explicit password-confirmed deletion revokes access immediately, and the cleanup job removes the records and originals. The endpoint returns a failure count when a batch needs retrying. Monitor it in Vercel. Other hosts can call the same route daily with the Bearer secret.

## Ordering and menu imports

- In **Event → Restaurant menus → Add menu**, select **Biplob takeaway menu** to import the 95 dishes from the supplied October 2026 PDF, with the original stored privately for attendees. Menu items with an unclear price or conditional availability are flagged.
- Other imports use PDF.js for selectable PDF text and layout, local English OCR for scan pages and images, and a text parser. Files can be up to 4 MB. PDF extraction covers the first 12 pages per file. For longer menus, import the remaining pages separately.
- URL import works for public HTTPS sources that permit a browser request. If blocked, download the file and upload it, or paste the text. Imported HTML is reduced to text.
- Menu layouts, allergen symbols and complex packages can require editing. Unknown prices block ordering. Packages with incomplete course choices need review before they can be ordered. To add a fixed-price meal manually, use the package price as the base and add choice groups for each course. Put extra charges on the relevant choice and use zero for included choices. Existing orders keep their recorded prices and choices if the underlying menu changes.
- Changing the confirmed date resets attendance so people can respond to the new date. People marked as not attending stay in the availability poll. Explicitly allocated expenses and recorded payments remain on their balance.
- The attached voice clip is the first playback source on every fresh page launch. An MP3 copy covers browsers that cannot play Ogg Opus. If audible autoplay is blocked, select **Play intro** in the header.

### Optional AI interpretation

Set `MENU_AI_BASE_URL`, `MENU_AI_API_KEY` and `MENU_AI_MODEL` to enable an OpenAI-compatible chat-completions provider. The base URL should include the API prefix, such as `https://api.openai.com/v1`. The provider needs JSON response mode. When the conventional parser returns mostly uncertain or empty results, extracted menu text is sent to that provider and interpreted entries are marked for review. This can incur provider charges. Leave these variables blank to use only the bundled tools.

## Checks

```sh
npm test
npm run typecheck
npm run lint
npm run build
```

Tests cover event credentials and isolation, expiry and file cleanup, stale edits, PDF and OCR extraction, the supplied menu, configurable choices and prices, expense reconciliation, payments and export boundaries. The full event API test runs the deployment migration on PostgreSQL through PGlite and exercises Supabase-shaped HTTP and Storage interfaces. Use a real Supabase project for deployment smoke testing.
