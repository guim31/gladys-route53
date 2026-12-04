# DNS dinámico de Route 53

Mantenga los registros A (y AAAA si lo desea) de una zona alojada en
[Amazon Route 53](https://aws.amazon.com/es/route53/) apuntando a la dirección
pública de su casa: `ejemplo.es`, `casa.ejemplo.es`, `*.ejemplo.es`… Gladys
lee con regularidad la dirección pública y actualiza Route 53 en cuanto cambia.
Esta integración es **solo para Amazon Route 53**: para otro proveedor de DNS
dinámico, busque su propia integración en la tienda.

> **Desarrollada sin el hardware: se agradecen sus comentarios.** Esta
> integración se ha probado contra [moto](https://github.com/getmoto/moto), un
> emulador de AWS (zona, registros, clave rechazada, permiso ausente, zona
> desconocida), pero no contra una cuenta real de AWS ni en una instalación
> real de Gladys. Si algo no funciona como se describe, indíquelo en el
> [foro de Gladys](https://community.gladysassistant.com) o en las
> [issues](https://github.com/guim31/gladys-route53/issues).

## Lo que necesita

- Gladys Assistant 5.1.0 o posterior, con acceso a Internet.
- Una cuenta de AWS con una **zona alojada pública** en Route 53 (el dominio
  puede estar registrado en cualquier sitio, siempre que use los servidores de
  nombres de Route 53).
- Un **usuario IAM** limitado a esta zona, y una **clave de acceso** para él
  (abajo). No use nunca las claves de la cuenta raíz.

## Puesta en marcha

1. En la consola de AWS, abra **IAM**, luego **Users**, y cree un usuario (sin
   acceso a la consola). Adjúntele la política de abajo como política en
   línea, con el ID de su zona alojada.
2. En la pestaña **Security credentials** del usuario, cree una **clave de
   acceso** (caso de uso: «Application running outside AWS»). Copie el ID de
   clave de acceso y la clave de acceso secreta: el secreto solo se muestra
   una vez.
3. En la consola de Route 53, **Hosted zones**, copie el **ID de la zona
   alojada** («Hosted zone ID»), como `Z0123456789ABCDEFGHIJ`.
4. En Gladys, abra **Integraciones**, luego esta integración, luego
   **Configuración**, y rellene:
   - **ID de clave de acceso** y **Clave de acceso secreta**: la clave del
     paso 2.
   - **ID de zona alojada**: el ID del paso 3.
   - **Nombres que actualizar**: los nombres completos, separados por comas,
     como `ejemplo.es, casa.ejemplo.es`. Hasta 8. Un registro ausente se crea.
   - **TTL (segundos)**: 300 por defecto; 60 hace visible un cambio más rápido.
   - **Actualizar los registros A (IPv4)**: activado por defecto.
   - **Actualizar los registros AAAA (IPv6)**: desactivado por defecto.
     Actívelo solo si la red Docker de Gladys sale a Internet por IPv6.
   - **Comprobación de la dirección pública**: frecuencia de lectura de la
     dirección pública, 5 minutos por defecto. Solo se llama a Route 53 cuando
     un registro debe cambiar.
   - **Idioma de los textos de la integración**: el idioma de los nombres de
     las funciones y de los resultados.
5. Guarde. El estado de conexión indica lo que falta o lo que AWS ha rechazado.
6. En la pestaña **Descubrir**, añada los dispositivos que quiera seguir.

### Política IAM

La política más pequeña que funciona: leer la zona y sus registros, y solo
hacer UPSERT de registros A y AAAA. Sustituya `Z0123456789ABCDEFGHIJ` por el ID
de su zona alojada.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["route53:GetHostedZone", "route53:ListResourceRecordSets"],
      "Resource": "arn:aws:route53:::hostedzone/Z0123456789ABCDEFGHIJ"
    },
    {
      "Effect": "Allow",
      "Action": "route53:ChangeResourceRecordSets",
      "Resource": "arn:aws:route53:::hostedzone/Z0123456789ABCDEFGHIJ",
      "Condition": {
        "ForAllValues:StringEquals": {
          "route53:ChangeResourceRecordSetsRecordTypes": ["A", "AAAA"],
          "route53:ChangeResourceRecordSetsActions": ["UPSERT"]
        }
      }
    }
  ]
}
```

Para limitar también los nombres, añada
`"route53:ChangeResourceRecordSetsNormalizedRecordNames": ["casa.ejemplo.es"]`
a la condición. Un comodín se escribe ahí `\052`, en JSON `"\\052.ejemplo.es"`.

## Dispositivos

- **Un dispositivo por nombre** («casa.ejemplo.es (Route 53)»), con textos:
  - **Dirección IPv4 (A)** y **Dirección IPv6 (AAAA)**: el valor vigente en
    Route 53 (solo las familias activadas).
  - **Último resultado**: `Al día`, `En espera`, o el último error (clave de
    acceso rechazada, permiso denegado, zona alojada no encontrada, nombre
    fuera de la zona…).
  - **Última actualización**: cuándo se comprobó o modificó el registro por
    última vez.
- **Dirección pública (Route 53)**: la **IPv4 pública** y/o la **IPv6
  pública** de la casa.

Antes de modificar nada, la integración lee los registros del nombre y solo
envía lo que difiere (un cambio agrupado por nombre, A y AAAA juntos). Solo
llama a Route 53 cuando la dirección pública difiere de la vigente, cuando
cambia un nombre, la clave, la zona o el TTL, una vez al día para comprobar que
nadie ha modificado el registro a mano, o a petición. Lo que contiene Route 53
se conserva: un reinicio de Gladys no envía nada. Una actualización fallida se
reintenta tras 2, 4, 8… minutos (una hora como máximo); una clave rechazada,
un permiso ausente o una zona desconocida esperan una nueva dirección o una
nueva configuración.

## Panel de control

El widget **DNS dinámico Route 53** muestra la dirección pública, una fila por
nombre (su dirección si está al día, el error si no), la hora de la última
comprobación y un botón **Actualizar ahora**. Sus ajustes ocultan la dirección
pública (**Mostrar la dirección pública**) y el botón (**Mostrar el botón Actualizar**).

## Escenas

### Disparadores

- **Route 53: dirección pública cambiada**: la dirección IPv4 o IPv6 pública
  de la casa ha cambiado. Filtro: **Dirección** (IPv4 o IPv6). Variables:
  **Familia de dirección**, **Nueva dirección**, **Dirección anterior**.
- **Route 53: registro actualizado**: Route 53 ha modificado los registros de
  un nombre (nueva dirección o TTL corregido). Filtro: **Nombre**. Variables: **Nombre**, **Dirección
  IPv4**, **Dirección IPv6**.
- **Route 53: actualización fallida**: no se ha podido actualizar un nombre,
  una vez por error y no en cada intento. Filtros: **Nombre**, **Motivo**.
  Variables: **Nombre**, **Motivo**, **Respuesta de Route 53**.

### Acciones

- **Route 53: actualizar ahora**: lee y corrige cada registro. Falla si no se
  ha podido actualizar un nombre. Salidas: **Nombres al día**, **IPv4
  pública**, **IPv6 pública**.

La acción **Actualizar ahora** de la pantalla Configuración hace lo mismo,
como máximo una vez por minuto.

### Ideas de escenas

- Recibir un mensaje cuando cambia la dirección pública de la casa.
- Recibir un mensaje cuando una actualización falla con el motivo **Permiso
  denegado**.

## Solución de problemas

- **«AWS rechaza la clave de acceso»**: compruebe el ID de clave de acceso y el
  secreto (cree una nueva clave si ha perdido el secreto), y que la clave esté
  activa.
- **«Al usuario IAM le falta un permiso en la zona»**: adjunte la política de
  arriba, con el ID de zona alojada correcto.
- **«Route 53 no encuentra la zona alojada»**: copie de nuevo el ID de la zona
  alojada desde la consola de Route 53.
- **«Un nombre no pertenece a la zona alojada»**: un nombre debe terminar con
  el nombre de la zona.
- **«Un nombre tiene un registro alias o con enrutamiento»**: la integración
  nunca sustituye un alias (CloudFront, balanceador de carga…) ni un registro
  ponderado, de latencia o de conmutación por error. Use otro nombre.
- **«Route 53 ha rechazado un cambio»**: a menudo un CNAME ya presente en el
  nombre. Los registros muestran la respuesta de Route 53.
- Una vez corregido el problema en AWS, guarde de nuevo la configuración o use
  **Actualizar ahora**: un nombre rechazado no se reintenta antes.
- **«No se puede leer la IPv6 pública»**: la red Docker de Gladys no tiene
  IPv6. Desactive **Actualizar los registros AAAA (IPv6)**.
- Para más detalle, inicie la integración con la variable de entorno
  `LOG_LEVEL=debug`. El secreto y la clave de acceso nunca aparecen en los
  registros.

## Límites

- Solo Amazon Route 53, una zona alojada por instalación, 8 nombres como
  máximo.
- Las llamadas a la API de Route 53 son gratuitas, y muy por debajo del límite
  de AWS de 5 solicitudes por segundo; AWS factura la zona alojada (unos 0,50
  USD al mes).
- La dirección pública se lee en tres servicios de Internet (ipify, icanhazip,
  ident.me); dos deben coincidir antes de mover un registro: una respuesta
  errónea nunca cambia su DNS.
- IPv6 necesita IPv6 en la red Docker de Gladys, lo que es poco habitual.
- Detrás de un CGNAT (algunos routers 4G y de fibra), la dirección pública es
  compartida y el DNS dinámico no puede llegar a su casa.
- Sin relación con Amazon Web Services. Amazon Route 53 es una marca de
  Amazon.com, Inc. o sus filiales.
