-- Only Gemini native mask editing is capped at 2K. Historical rows that
-- advertise mask editing while offering only 4K output on an active Gemini
-- native channel must clear the flag without touching other capabilities.
-- OpenAI Images 4K mask models are valid and must be preserved. Non-array or
-- missing resolutions on a Gemini native channel are treated as unsupported.
-- If multiple active channels ever exist, any active Gemini native channel wins.
UPDATE public_models m
SET capabilities = jsonb_set(m.capabilities, '{maskEditing}', 'false'::jsonb, true)
WHERE m.capabilities->>'maskEditing' = 'true'
  AND EXISTS (
    SELECT 1
    FROM public_model_channels c
    JOIN ai_endpoints e ON e.id = c.endpoint_id
    WHERE c.public_model_id = m.id
      AND c.is_active
      AND c.enabled
      AND e.enabled
      AND e.purpose = 'image'
      AND e.protocol = 'gemini_native'
  )
  AND CASE
    WHEN jsonb_typeof(m.capabilities->'resolutions') = 'array' THEN NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(m.capabilities->'resolutions') AS r(value)
      WHERE r.value IN ('1K', '2K')
    )
    ELSE true
  END;
