-- Batch 2D-K: Session-scoped active persona tracking for shared Customer/Partner User identity
ALTER TABLE "refresh_tokens"
  ADD COLUMN "activePersona" VARCHAR(20);

ALTER TABLE "refresh_tokens"
  ADD CONSTRAINT "refresh_tokens_active_persona_check"
  CHECK ("activePersona" IS NULL OR "activePersona" IN ('CUSTOMER', 'PROVIDER'));
