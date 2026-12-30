-- CreateTable
CREATE TABLE "two_factor" (
    "user_id" INTEGER NOT NULL,
    "secret_encrypted" TEXT NOT NULL,
    "enabled_at" TIMESTAMP(3),
    "last_used_step" INTEGER,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3),
    "daily_failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "daily_window_start" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "two_factor_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "two_factor_recovery_codes" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "two_factor_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "two_factor_resets" (
    "user_id" INTEGER NOT NULL,
    "link_token_hash" TEXT,
    "link_expires_at" TIMESTAMP(3),
    "links_sent" INTEGER NOT NULL DEFAULT 0,
    "links_window_start" TIMESTAMP(3),
    "last_link_sent_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "available_at" TIMESTAMP(3),
    "halfway_reminder_sent_at" TIMESTAMP(3),
    "final_reminder_sent_at" TIMESTAMP(3),
    "cancel_token_hashes" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "two_factor_resets_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "two_factor_recovery_codes_user_id_code_hash_key" ON "two_factor_recovery_codes"("user_id", "code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "two_factor_resets_link_token_hash_key" ON "two_factor_resets"("link_token_hash");

-- CreateIndex
CREATE INDEX "two_factor_resets_available_at_idx" ON "two_factor_resets"("available_at");

-- AddForeignKey
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "two_factor_recovery_codes" ADD CONSTRAINT "two_factor_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "two_factor_resets" ADD CONSTRAINT "two_factor_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

