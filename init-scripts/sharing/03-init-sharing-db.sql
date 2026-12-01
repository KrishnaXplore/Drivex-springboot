CREATE TABLE IF NOT EXISTS shares (
    id SERIAL PRIMARY KEY,
    resource_type VARCHAR(20) NOT NULL,
    resource_id BIGINT NOT NULL,
    owner_id BIGINT NOT NULL,
    shared_with_user_id BIGINT,
    share_token VARCHAR(64) UNIQUE,
    permission VARCHAR(20) NOT NULL DEFAULT 'VIEW',
    expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_shares_owner_id ON shares(owner_id);
CREATE INDEX IF NOT EXISTS idx_shares_shared_with ON shares(shared_with_user_id);
CREATE INDEX IF NOT EXISTS idx_shares_token ON shares(share_token);
