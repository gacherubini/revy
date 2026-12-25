-- Personal WhatsApp: the key to download the audio later (address, cipher key, hashes, duration, size, format).
-- Never the file. Goes away with the row (deleted or 90 days); editing clears it.
alter table whatsapp_pessoal_mensagens add column if not exists midia jsonb;
