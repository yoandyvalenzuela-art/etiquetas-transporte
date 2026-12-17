/* Conexión con la base de datos compartida (Supabase).
 * Déjalo vacío para usar la app sola en este navegador (como antes).
 * Rellénalo con los datos de Supabase → Project Settings → API:
 *   url:     "Project URL"            (https://xxxx.supabase.co)
 *   anonKey: "anon public" / "Publishable key"
 * La clave anon/publishable es pública a propósito: la seguridad la ponen los usuarios y las reglas (RLS).
 * NUNCA pongas aquí la clave "service_role" / "secret".
 */
window.SUPABASE_CONFIG = {
  url: "",
  anonKey: "",
};
