-- Durable NEXA conversations and server-authorized monthly AI usage.
CREATE TABLE IF NOT EXISTS public.ai_chat_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New Chat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_conversations_owner_updated
  ON public.ai_chat_conversations (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.ai_chat_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sender TEXT NOT NULL CHECK (sender IN ('user', 'assistant')),
  content TEXT NOT NULL CHECK (length(content) <= 50000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ai_chat_messages_conversation_owner_fk
    FOREIGN KEY (conversation_id, user_id)
    REFERENCES public.ai_chat_conversations(id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_owner_conversation_created
  ON public.ai_chat_messages (user_id, conversation_id, created_at ASC);

ALTER TABLE public.ai_chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_chat_conversations, public.ai_chat_messages FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.ai_chat_conversations, public.ai_chat_messages TO authenticated;

DROP POLICY IF EXISTS "Users manage their NEXA conversations" ON public.ai_chat_conversations;
CREATE POLICY "Users manage their NEXA conversations"
  ON public.ai_chat_conversations FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users manage their NEXA messages" ON public.ai_chat_messages;
CREATE POLICY "Users manage their NEXA messages"
  ON public.ai_chat_messages FOR ALL TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND EXISTS (
      SELECT 1 FROM public.ai_chat_conversations c
      WHERE c.id = conversation_id AND c.user_id = (SELECT auth.uid())
    )
  );

-- Atomic quota gate; direct client writes to subscription_usage remain denied.
CREATE OR REPLACE FUNCTION public.consume_feature_usage(p_feature_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_enabled BOOLEAN;
  v_limit INT;
  v_period_start DATE := date_trunc('month', now())::date;
  v_period_end DATE := (date_trunc('month', now()) + interval '1 month - 1 day')::date;
  v_usage INT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT pe.is_enabled, pe.limit_value
    INTO v_enabled, v_limit
  FROM public.user_subscriptions us
  JOIN public.plan_entitlements pe ON pe.plan_id = us.plan_id
  WHERE us.user_id = v_user_id
    AND us.status IN ('active', 'trialing', 'non_renewing')
    AND us.current_period_end > now()
    AND pe.feature_code = p_feature_code
  ORDER BY us.current_period_end DESC
  LIMIT 1;

  IF NOT FOUND OR NOT COALESCE(v_enabled, false) THEN
    RAISE EXCEPTION 'Feature is not available on the current plan' USING ERRCODE = '42501';
  END IF;
  IF v_limit IS NOT NULL AND v_limit < 1 THEN
    RAISE EXCEPTION 'Monthly usage limit reached' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subscription_usage
    (id, user_id, feature_code, period_start, period_end, usage_count, limit_value)
  VALUES
    ('usg_' || v_user_id::text || '_' || p_feature_code || '_' || v_period_start::text,
     v_user_id, p_feature_code, v_period_start, v_period_end, 1, v_limit)
  ON CONFLICT (user_id, feature_code, period_start) DO UPDATE
    SET usage_count = public.subscription_usage.usage_count + 1,
        limit_value = EXCLUDED.limit_value,
        period_end = EXCLUDED.period_end,
        updated_at = now()
    WHERE EXCLUDED.limit_value IS NULL
       OR public.subscription_usage.usage_count < EXCLUDED.limit_value
  RETURNING usage_count INTO v_usage;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Monthly usage limit reached' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'featureCode', p_feature_code,
    'usageCount', v_usage,
    'limit', v_limit,
    'remaining', CASE WHEN v_limit IS NULL THEN NULL ELSE GREATEST(0, v_limit - v_usage) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_feature_usage(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_feature_usage(TEXT) TO authenticated;
