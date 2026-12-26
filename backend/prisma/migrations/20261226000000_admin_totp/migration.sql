-- Two-step sign-in for platform staff (authenticator app secret).
ALTER TABLE "User" ADD COLUMN "totpSecret" TEXT;
