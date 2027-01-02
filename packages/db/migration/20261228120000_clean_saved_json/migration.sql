UPDATE "opencode_message" AS "saved" SET "data" = "cleaned"."data"
FROM (
  SELECT "session_id", "id", replace(replace(regexp_replace(regexp_replace(
      replace("data", '\\', chr(1)),
      '\\u([dD][89abAB][[:xdigit:]]{2})\\u([dD][c-fC-F][[:xdigit:]]{2})', chr(2) || '\1' || chr(2) || '\2', 'g'),
      '\\u(?:0000|[dD][89a-fA-F][[:xdigit:]]{2})', '\\ufffd', 'g'),
      chr(2), '\u'), chr(1), '\\') AS "data"
  FROM "opencode_message"
  WHERE "data" ~ '\\u(?:0000|[dD][89a-fA-F][[:xdigit:]]{2})'
) AS "cleaned"
WHERE "saved"."session_id" = "cleaned"."session_id" AND "saved"."id" = "cleaned"."id" AND "saved"."data" <> "cleaned"."data";--> statement-breakpoint
UPDATE "opencode_inbox" AS "saved" SET "payload" = "cleaned"."payload"
FROM (
  SELECT "session_id", "id", replace(replace(regexp_replace(regexp_replace(
      replace("payload", '\\', chr(1)),
      '\\u([dD][89abAB][[:xdigit:]]{2})\\u([dD][c-fC-F][[:xdigit:]]{2})', chr(2) || '\1' || chr(2) || '\2', 'g'),
      '\\u(?:0000|[dD][89a-fA-F][[:xdigit:]]{2})', '\\ufffd', 'g'),
      chr(2), '\u'), chr(1), '\\') AS "payload"
  FROM "opencode_inbox"
  WHERE "payload" ~ '\\u(?:0000|[dD][89a-fA-F][[:xdigit:]]{2})'
) AS "cleaned"
WHERE "saved"."session_id" = "cleaned"."session_id" AND "saved"."id" = "cleaned"."id" AND "saved"."payload" <> "cleaned"."payload";
