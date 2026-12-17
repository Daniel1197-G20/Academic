# NEXA Groq provider setup

NEXA calls Groq from the `nexa-ai` Supabase Edge Function. Keep `GROQ_API_KEY` out of browser variables, Vercel environment variables, and tracked files.

## Configure the production secret

In Supabase Dashboard, open **Edge Functions → Secrets**, add `GROQ_API_KEY`, paste the Groq API key, and save.

Alternatively, create `supabase/functions/.env` locally with `GROQ_API_KEY=<your Groq key>` and run:

```sh
supabase secrets set --env-file supabase/functions/.env --project-ref <your-project-ref>
```

The CLI uploads every variable in that env file. Keep it untracked and do not print its contents. Supabase applies secret changes to Edge Functions without a redeploy.

## Deploy NEXA

From the repository root:

```sh
supabase functions deploy nexa-ai --project-ref <your-project-ref> --use-api
```

Keep JWT verification enabled. The function also verifies the bearer session with Supabase Auth and applies the existing atomic subscription quota reservation before contacting Groq. The default Groq model remains `openai/gpt-oss-120b`.

## Remove old Vercel settings

After deploying and verifying NEXA, remove `GROQ_API_KEY`, `GROQ_API_URL`, `GROQ_MODEL`, `GROK_API_KEY`, `GROK_API_URL`, and `XAI_API_KEY` from the Vercel project if present. The Vercel API keeps its unrelated routes; production calls to its legacy AI handler now return a migration error rather than calling a provider.
