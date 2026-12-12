# Deploy

Corre en **proxy2** (74.208.11.221) detrás de su nginx. Node ≥ 22.

```
~/dotrino-whatsapp            clon del repo
~/.dotrino-whatsapp/          el enlace con la bóveda y el estado, cifrados
~/cc-whatsapp.config.cjs      pm2: PORT 8097, WHATSAPP_DIR
https://proxy2.dotrino.com/whatsapp  →  127.0.0.1:8097   (access_log off)
```

## Dos emparejamientos, y por qué

En la bóveda de la cuenta que recibe los chats:

1. **El aparato que escribe en el messenger**: `dotrino-vault pair --scope sign`. Va **sin**
   `--service`: un servicio no puede escribir en el messenger en nombre de la cuenta.
   En proxy2: `WHATSAPP_DIR=~/.dotrino-whatsapp node bin/cli.js enroll '<invitación>'`
2. **El que lee los secretos**: `dotrino-vault pair --service whatsapp`.
   En proxy2: `npx dotrino-env enroll --ns whatsapp`

## Secretos (cajón `whatsapp`)

| Variable | Qué es |
|---|---|
| `WHATSAPP_TOKEN` | token permanente de un usuario del sistema, con `whatsapp_business_messaging` |
| `WHATSAPP_APP_SECRET` | *App secret* de la app de Meta |
| `WHATSAPP_VERIFY_TOKEN` | una cadena al azar; la misma se escribe en Meta |
| `WHATSAPP_PHONE_NUMBER_ID` | el número que se atiende |
| `DEEPSEEK_API_KEY` | la llave del asistente |

Se guardan con `dotrino-env` desde proxy2, ya emparejado. Las dos de Meta, tecleadas sin verse:

```sh
ssh -t dotrino-proxy2 dotrino-whatsapp/scripts/set-meta-secrets.sh
```

Las demás, con `dotrino-env import` o `dotrino-env set --ns whatsapp`.

## nginx

En el bloque 443 de `proxy2.dotrino.com`:

```nginx
location /whatsapp {
    access_log off;
    proxy_pass http://127.0.0.1:8097;
    proxy_read_timeout 120s;
    client_max_body_size 1m;
}
```

## Meta

App → WhatsApp → Configuration → *Callback URL* `https://proxy2.dotrino.com/whatsapp`, el *verify
token* y el campo `messages`.

## Actualizar

```sh
cd ~/dotrino-whatsapp && git pull && npm ci && pm2 restart dotrino-whatsapp
curl -s https://proxy2.dotrino.com/whatsapp/version
```
