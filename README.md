# dotrino-whatsapp

> **Parte del ecosistema [Dotrino](https://dotrino.com).** Dotrino es un ecosistema de aplicaciones centradas en la privacidad de los datos: tu información es tuya, y las decisiones sobre ella también — qué compartes, con quién, cuándo y por qué. Sin anuncios, sin cookies, sin rastreo de datos, sin vender tu identidad a nadie.

Lleva un número de **WhatsApp Business** a tu **[Dotrino Messenger](https://messenger.dotrino.com)**:

- **Un chat por persona**, con su nombre y su número, en todos los aparatos de tu cuenta.
- **Un asistente contesta de inmediato** y tú ves en el chat lo que dice.
- **Tomas la conversación con solo escribir.** El asistente se calla en ese chat hasta que escribas `/bot`.
- «Responder» en el messenger llega a WhatsApp como respuesta a ese mensaje. Los archivos van y vienen.
- Si WhatsApp no entrega algo (pasaron más de 24 horas desde el último mensaje de esa persona), te lo dice en el chat.

## Cómo funciona

```
WhatsApp → Meta (Cloud API) → POST /whatsapp → dotrino-whatsapp → sellado → tu messenger
```

Es un aparato más de tu cuenta, con su propia llave (`@dotrino/remote-agent`). Lo que va entre él y
tus aparatos viaja cifrado de extremo a extremo. Lo que pasa por WhatsApp lo ve Meta, y el texto de
los chats que lleva el asistente lo ve DeepSeek (sin el nombre ni el número de la persona).

Solo atiende el número configurado. Los avisos de otros números de la misma cuenta de Meta se
descartan sin guardarlos ni registrarlos.

En el disco quedan, cifrados con la llave de la máquina, los últimos 20 mensajes de cada chat y qué
mensaje del messenger es cuál en WhatsApp.

Si el messenger no está disponible, el aviso se contesta con un 500 y Meta lo vuelve a mandar.

## Uso

Instalación en un servidor: [`DEPLOY.md`](./DEPLOY.md).

```sh
dotrino-whatsapp enroll '<invitación>'   # lo empareja como un aparato de la cuenta
dotrino-whatsapp info                    # qué aparato es
dotrino-env run --ns whatsapp -- dotrino-whatsapp serve
```

## Desarrollo

```sh
npm ci && npm run type-check && npm test
cd ../dotrino-test && npm run smoke:whatsapp   # proxio, bóveda, agente y teléfono en local
```

## Licencia

MIT — © Dotrino
