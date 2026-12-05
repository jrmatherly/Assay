---
paths:
  - "packages/supabase/**"
  - "packages/cv-parser/**"
  - "apps/web/app/api/cv/**"
  - "apps/web/app/api/user/avatar/**"
  - "apps/web/app/api/user/account/**"
  - "packages/auth/src/link-anonymous-user*.ts"
---

# Storage, CVs and avatars

`packages/supabase` exports `uploadFile` and `getPublicUrl` for the public `user-uploads` bucket, `uploadPrivateFile` / `downloadFile` for the private `cvs` bucket, plus `cvStorageObject`, `deleteFile` and `deleteUserFiles`.

## CVs are private

- CVs go to the private `cvs` bucket (`public=false`, created by the infra SQL script, not by the app) with `Cache-Control: private, no-store`. Never to the public `user-uploads` bucket, whose objects Cloudflare caches for hours. Avatars stay public.
- `users.cv_url` holds the object path (`{userId}/{uuid}.{ext}`), never a URL.
- The owner downloads their CV from `GET /api/cv/file`, which resolves the path with `cvStorageObject` and answers `attachment` + `no-store`. `cvStorageObject` accepts only a path in the caller's own folder, or a public `user-uploads/cvs/{userId}/` URL from before CVs were private.

## CV upload (`POST /api/cv/upload`)

- Validation: PDF type, 10MB max, and zero-byte files are rejected.
- The route parses before it stores anything.
- Errors: a file the parser cannot read (`CvUnreadableError` from `packages/cv-parser`) is a 422. Any other parser failure is a 500, a Storage failure a 503 and a database failure a 500, each with its own message.
- The file is stored as `{userId}/{uuid}.{ext}` in the `cvs` bucket and never under the client's file name. Names with `/`, `\` or `..` get a 400.
- The upload saves its object path in `users.cv_url` and then removes the CV it replaced, only when `cvStorageObject` places the old value inside the user's own folder.
- An upload that finds the user row gone (the account was deleted meanwhile) removes its own new object.
- A re-upload replaces the previous CV's skills: the merge drops from `users.skills` every skill the previous `cv_parsed_data` listed (compared after the same cleaning), then adds the new parse's. Skills the user added by hand stay. Only an AI parse (`ParsedCV.extraction === "ai"`) replaces; the keyword fallback, which runs when the model fails or has no key, only adds, so an outage never wipes CV skills. Accepted limits: a skill the user typed that the previous parse also listed is dropped when the new CV lacks it, and skills from a parse that is no longer stored count as hand-added. Why: the model words a skill differently on each parse ("Microsoft Copilot", "Copilot"), and adding to the old list piled near-duplicates up to the cap. The parser's `SKILL_NAMING_RULE` (`packages/cv-parser/src/index.ts`) asks for one short name per skill. Test: the re-upload cases in `apps/web/lib/__tests__/cv-upload-route.test.ts`.
- The skills merge keeps the user's own skills first, strips HTML tags and trims as `profilePatchSchema` does, drops blanks and skills over `MAX_PROFILE_SKILL_LENGTH`, and stops at `MAX_PROFILE_SKILLS` (`@ever-hust/utils`). The stored list must pass `profilePatchSchema`: the skills editor saves the whole list, so one the schema refuses can never be edited again. Any other writer of `users.skills` holds to the same two limits.

## Storage paths

`uploadFile` and `uploadPrivateFile` throw on `.`/`..` segments (also `%2e`), backslashes and control characters, because the service-role upload puts the path into the URL unencoded. The URL parser drops tab/CR/LF, so `.\t.` would become `..`.

## Avatar upload (`POST /api/user/avatar`, `avatars/{userId}.{ext}`)

- Saves `users.photo_url` under a row lock with `update ... returning`.
- When no row matched it removes the object it just stored and answers 500.
- When the extension changed it removes the previous avatar, only when that path is `avatars/{userId}.jpg|png|webp`.

## Files on account delete

- `DELETE /api/user/account` calls `deleteUserFiles` after the user row is deleted, never on the 409 path.
- `deleteUserFiles` removes every CV in `{userId}/` of the `cvs` bucket and in `cvs/{userId}/` of `user-uploads` (each listed page by page) and `avatars/{userId}.jpg|png|webp`. It logs failures and never throws.
- `linkAnonymousUser` calls `deleteUserFiles(guestId)` once the guest row is deleted.

## Env reads in this package

`server.ts` and `storage.ts` never read `process.env.NEXT_PUBLIC_*` directly. See `.claude/rules/env-startup.md`.
