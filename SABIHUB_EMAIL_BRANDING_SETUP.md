# Sabihub email activation

Repository configuration now uses `Sabihub <no-reply@sabihub.online>`, replies to `support@sabihub.online`, and links to `https://sabihub.online`. Supabase Auth SMTP is configured for Resend in `supabase/config.toml`, using the existing server-only `RESEND_API_KEY`; the six Auth HTML templates are in `supabase/templates/`.

## Resend domain status

The connected Resend account now contains `sabihub.online` in `us-east-1`, sending enabled, receiving disabled. Its status is `not_started`. The DNS provider is not connected here, so add these exact DNS-only records in the authoritative DNS zone. Check existing same-name records first; merge SPF mechanisms into an existing SPF TXT value rather than creating a second one.

| Type | Name | Value | Priority |
| --- | --- | --- | --- |
| TXT (DKIM) | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDcFyiWSsGlwbXGuQaadSnGwVcuLaCfpEspcrnZMy+G09Tn6nQ2U80NXpVu5Yu+80thDh9fmyMWbG/wfCXpgcmfEsGg6br0y9NyUrvjnSnV/8IWrwFDoBgisY/jaPcru9dXFaYD2rUC44uUWieheEXHBteT9mYt9nY2fIvcpM8KpwIDAQAB` | — |
| MX | `send` | `feedback-smtp.us-east-1.amazonses.com` | 10 |
| TXT (SPF) | `send` | `v=spf1 include:amazonses.com ~all` | — |
| CNAME | `rsend` | `send.forge.rmta.net` | — |

After DNS is saved, trigger domain verification in Resend. Do not use the sender for production delivery until Resend reports `verified`.

## Supabase production settings still required

Apply the equivalent Auth SMTP settings in the linked Supabase project's Authentication → SMTP Settings: host `smtp.resend.com`, port `465`, username `resend`, password the existing Resend API key, sender email `no-reply@sabihub.online`, sender name `Sabihub`. Set the production Site URL to `https://sabihub.online`, allow the production Auth callback URLs, and upload the six templates from `supabase/templates/`. Keep `RESEND_API_KEY` server-side; do not add it to any `VITE_` variable.

The local repository config does not update the hosted Supabase project's dashboard settings. Production delivery and the signup, reset, booking, and payment email flows remain unverified until DNS is verified, the production settings are applied, and controlled live tests are run.

## Existing application event coverage

The current shared Resend service is used for welcome emails, tutor application updates, booking/payment confirmation, and admin campaigns. Existing preference rows and profile controls cover booking, payment, tutor, academic reminder, announcement, and in-app categories. This audit did not find email dispatches for booking accept/reject/cancel/reminders/session changes, subscription lifecycle events, study reminders, unread messages, or missed calls. Those need event-specific producers and preference checks before they can be considered covered; database/realtime notifications remain in-app only.
