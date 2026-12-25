-- The conversation's Claude account (Claude accounts, part 1): reopening the conversation returns to the same account.
-- 015 to 017 are reserved for observability; migrate accepts the gap.
alter table conversas add column if not exists conta_claude text;
