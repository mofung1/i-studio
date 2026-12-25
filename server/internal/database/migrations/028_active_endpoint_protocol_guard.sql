-- Active public model channels rely on capabilities verified for the endpoint
-- protocol. Changing the protocol would leave published mask/background/upscale/
-- quality capabilities stale, so require switching or clearing bindings first.
CREATE OR REPLACE FUNCTION protect_active_endpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(79140001);
 IF (NOT NEW.enabled OR NEW.purpose<>'image') AND EXISTS(SELECT 1 FROM public_model_channels WHERE endpoint_id=NEW.id AND is_active) THEN
  RAISE EXCEPTION 'switch or clear active model channels before disabling endpoint';
 END IF;
 IF NEW.protocol IS DISTINCT FROM OLD.protocol AND EXISTS(SELECT 1 FROM public_model_channels WHERE endpoint_id=NEW.id AND is_active) THEN
  RAISE EXCEPTION 'switch or clear active model channels before changing endpoint protocol';
 END IF;
 RETURN NEW;
END $$;
