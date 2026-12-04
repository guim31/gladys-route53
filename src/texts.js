// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys: device and feature names, the result
// of a name, the connection status, the reports of the "Update now" action.
// Four languages, the four of the Gladys interface; German says "du", Spanish
// "usted". test/i18n.test.js checks every table.
// -----------------------------------------------------------------------------

import { LANGUAGES } from './config.js';
import { ERROR_KINDS, RESULTS } from './route53.js';

export const LANGUAGE_FALLBACK = 'en';

export const pick = (text, language) => text[language] ?? text[LANGUAGE_FALLBACK];

/** A multi-language object built by a function of the language. */
export const all = (render) => Object.fromEntries(LANGUAGES.map((lang) => [lang, render(lang)]));

// Feature names (frozen at creation in Gladys) and device names.
export const NAMES = {
  publicDevice: {
    en: 'Public address (Route 53)',
    fr: 'Adresse publique (Route 53)',
    de: 'Öffentliche Adresse (Route 53)',
    es: 'Dirección pública (Route 53)',
  },
  public: {
    ipv4: { en: 'Public IPv4', fr: 'IPv4 publique', de: 'Öffentliche IPv4', es: 'IPv4 pública' },
    ipv6: { en: 'Public IPv6', fr: 'IPv6 publique', de: 'Öffentliche IPv6', es: 'IPv6 pública' },
  },
  ipv4: {
    en: 'IPv4 address (A)',
    fr: 'Adresse IPv4 (A)',
    de: 'IPv4-Adresse (A)',
    es: 'Dirección IPv4 (A)',
  },
  ipv6: {
    en: 'IPv6 address (AAAA)',
    fr: 'Adresse IPv6 (AAAA)',
    de: 'IPv6-Adresse (AAAA)',
    es: 'Dirección IPv6 (AAAA)',
  },
  result: {
    en: 'Last result',
    fr: 'Dernier résultat',
    de: 'Letztes Ergebnis',
    es: 'Último resultado',
  },
  lastUpdate: {
    en: 'Last update',
    fr: 'Dernière mise à jour',
    de: 'Letzte Aktualisierung',
    es: 'Última actualización',
  },
};

// The result of a name, as the "Last result" feature and the widget show it.
export const RESULT_TEXT = {
  [RESULTS.UPDATED]: { en: 'Up to date', fr: 'À jour', de: 'Aktuell', es: 'Al día' },
  no_address: {
    en: 'Public address unknown',
    fr: 'Adresse publique inconnue',
    de: 'Öffentliche Adresse unbekannt',
    es: 'Dirección pública desconocida',
  },
  pending: { en: 'Waiting', fr: 'En attente', de: 'Wartet', es: 'En espera' },
  [ERROR_KINDS.CREDENTIALS]: {
    en: 'Access key refused',
    fr: "Clé d'accès refusée",
    de: 'Zugriffsschlüssel abgelehnt',
    es: 'Clave de acceso rechazada',
  },
  [ERROR_KINDS.DENIED]: {
    en: 'Permission denied',
    fr: 'Permission refusée',
    de: 'Berechtigung verweigert',
    es: 'Permiso denegado',
  },
  [ERROR_KINDS.ZONE]: {
    en: 'Hosted zone not found',
    fr: 'Zone hébergée introuvable',
    de: 'Gehostete Zone nicht gefunden',
    es: 'Zona alojada no encontrada',
  },
  [ERROR_KINDS.OUTSIDE]: {
    en: 'Name outside the zone',
    fr: 'Nom hors de la zone',
    de: 'Name außerhalb der Zone',
    es: 'Nombre fuera de la zona',
  },
  [ERROR_KINDS.CONFLICT]: {
    en: 'Alias or routing record in place',
    fr: 'Alias ou routage déjà en place',
    de: 'Alias- oder Routing-Eintrag vorhanden',
    es: 'Alias o enrutamiento existente',
  },
  [ERROR_KINDS.INVALID]: {
    en: 'Change refused by Route 53',
    fr: 'Modification refusée par Route 53',
    de: 'Änderung von Route 53 abgelehnt',
    es: 'Cambio rechazado por Route 53',
  },
  [ERROR_KINDS.SERVER]: {
    en: 'Route 53 error',
    fr: 'Erreur de Route 53',
    de: 'Route-53-Fehler',
    es: 'Error de Route 53',
  },
  [ERROR_KINDS.UNREACHABLE]: {
    en: 'Route 53 unreachable',
    fr: 'Route 53 injoignable',
    de: 'Route 53 nicht erreichbar',
    es: 'Route 53 inaccesible',
  },
};

// The connection status of the Configuration screen, and the failures of the
// actions (src/app.js).
export const STATUS_TEXT = {
  noAccessKey: {
    en: 'No access key: enter the access key ID of an IAM user allowed on the zone.',
    fr: "Aucune clé d'accès : saisissez l'ID de clé d'accès d'un utilisateur IAM autorisé sur la zone.",
    de: 'Kein Zugriffsschlüssel: Gib die Zugriffsschlüssel-ID eines IAM-Benutzers mit Rechten auf die Zone ein.',
    es: 'Falta la clave de acceso: introduzca el ID de clave de acceso de un usuario IAM autorizado en la zona.',
  },
  badAccessKey: {
    en: 'The access key ID is not valid: it looks like AKIA followed by 16 letters and digits.',
    fr: "L'ID de clé d'accès n'est pas valide : il ressemble à AKIA suivi de 16 lettres et chiffres.",
    de: 'Die Zugriffsschlüssel-ID ist ungültig: Erwartet wird AKIA, gefolgt von 16 Buchstaben und Ziffern.',
    es: 'El ID de clave de acceso no es válido: se parece a AKIA seguido de 16 letras y cifras.',
  },
  noSecret: {
    en: 'No secret access key: it is shown once, when the access key is created.',
    fr: "Aucune clé d'accès secrète : elle s'affiche une seule fois, à la création de la clé.",
    de: 'Kein geheimer Zugriffsschlüssel: Er wird nur einmal angezeigt, beim Erstellen des Schlüssels.',
    es: 'Falta la clave de acceso secreta: solo se muestra una vez, al crear la clave.',
  },
  noZone: {
    en: 'No hosted zone ID: copy it from the Route 53 console (Hosted zones).',
    fr: 'Aucun ID de zone hébergée : copiez-le depuis la console Route 53 (Hosted zones).',
    de: 'Keine ID der gehosteten Zone: Kopiere sie aus der Route-53-Konsole (Hosted zones).',
    es: 'Falta el ID de zona alojada: cópielo desde la consola de Route 53 (Hosted zones).',
  },
  badZone: {
    en: 'The hosted zone ID is not valid: it looks like Z0123456789ABCDEFGHIJ.',
    fr: "L'ID de zone hébergée n'est pas valide : il ressemble à Z0123456789ABCDEFGHIJ.",
    de: 'Die ID der gehosteten Zone ist ungültig: Erwartet wird etwa Z0123456789ABCDEFGHIJ.',
    es: 'El ID de zona alojada no es válido: se parece a Z0123456789ABCDEFGHIJ.',
  },
  noFamily: {
    en: 'Neither IPv4 nor IPv6 is turned on: turn on at least one.',
    fr: "Ni IPv4 ni IPv6 n'est activé : activez-en au moins un.",
    de: 'Weder IPv4 noch IPv6 ist eingeschaltet: Schalte mindestens eins ein.',
    es: 'Ni IPv4 ni IPv6 está activado: active al menos uno.',
  },
  noName: {
    en: 'No valid name: write the full names to update, like home.example.com.',
    fr: 'Aucun nom valide : écrivez les noms complets à mettre à jour, comme maison.exemple.fr.',
    de: 'Kein gültiger Name: Schreib die vollständigen Namen, wie home.example.com.',
    es: 'Ningún nombre válido: escriba los nombres completos que actualizar, como casa.ejemplo.es.',
  },
  malformed: {
    en: 'A name is not valid, or beyond the 8 allowed, and is ignored: check the configuration.',
    fr: "Un nom n'est pas valide, ou dépasse les 8 permis, et est ignoré : vérifiez la configuration.",
    de: 'Ein Name ist ungültig oder überschreitet die erlaubten 8 und wird ignoriert: Prüfe die Konfiguration.',
    es: 'Un nombre no es válido, o supera los 8 permitidos, y se ignora: revise la configuración.',
  },
  unexpected: {
    en: 'The update failed because of an unexpected error: see the logs.',
    fr: "La mise à jour a échoué à cause d'une erreur inattendue : voir les logs.",
    de: 'Das Update ist wegen eines unerwarteten Fehlers fehlgeschlagen: Sieh in den Protokollen nach.',
    es: 'La actualización ha fallado por un error inesperado: consulte los registros.',
  },
  [ERROR_KINDS.CREDENTIALS]: {
    en: 'AWS refuses the access key: check its ID and secret, and that it is active.',
    fr: "AWS refuse la clé d'accès : vérifiez son ID et son secret, et qu'elle est active.",
    de: 'AWS lehnt den Zugriffsschlüssel ab: Prüfe ID und Secret und ob er aktiv ist.',
    es: 'AWS rechaza la clave de acceso: compruebe su ID y su secreto, y que esté activa.',
  },
  [ERROR_KINDS.DENIED]: {
    en: 'The IAM user lacks a permission on the zone: see the policy in the documentation.',
    fr: "Il manque une permission sur la zone à l'utilisateur IAM : voir la politique dans la documentation.",
    de: 'Dem IAM-Benutzer fehlt eine Berechtigung für die Zone: Sieh dir die Richtlinie in der Doku an.',
    es: 'Al usuario IAM le falta un permiso en la zona: vea la política en la documentación.',
  },
  [ERROR_KINDS.ZONE]: {
    en: 'Route 53 does not find the hosted zone: check its ID.',
    fr: 'Route 53 ne trouve pas la zone hébergée : vérifiez son ID.',
    de: 'Route 53 findet die gehostete Zone nicht: Prüfe ihre ID.',
    es: 'Route 53 no encuentra la zona alojada: compruebe su ID.',
  },
  [ERROR_KINDS.OUTSIDE]: {
    en: 'A name does not belong to the hosted zone: check its spelling.',
    fr: "Un nom n'appartient pas à la zone hébergée : vérifiez son orthographe.",
    de: 'Ein Name gehört nicht zur gehosteten Zone: Prüfe die Schreibweise.',
    es: 'Un nombre no pertenece a la zona alojada: compruebe su ortografía.',
  },
  [ERROR_KINDS.CONFLICT]: {
    en: 'A name has an alias or routing policy record: it is left untouched.',
    fr: 'Un nom a un enregistrement alias ou à routage : il est laissé tel quel.',
    de: 'Ein Name hat einen Alias- oder Routing-Eintrag: Er bleibt unverändert.',
    es: 'Un nombre tiene un registro alias o con enrutamiento: se deja como está.',
  },
  [ERROR_KINDS.INVALID]: {
    en: 'Route 53 refused a change (a CNAME on the name?): see the logs.',
    fr: 'Route 53 a refusé une modification (un CNAME sur le nom ?) : voir les logs.',
    de: 'Route 53 hat eine Änderung abgelehnt (ein CNAME auf dem Namen?): Sieh in den Protokollen nach.',
    es: 'Route 53 ha rechazado un cambio (¿un CNAME en el nombre?): consulte los registros.',
  },
  failing: {
    en: 'A Route 53 update failed: it will be retried, see the logs.',
    fr: 'Une mise à jour Route 53 a échoué : elle sera retentée, voir les logs.',
    de: 'Ein Route-53-Update ist fehlgeschlagen: Es wird wiederholt, sieh in den Protokollen nach.',
    es: 'Una actualización de Route 53 ha fallado: se reintentará, consulte los registros.',
  },
  noAddress: {
    en: 'The public address cannot be read: check the internet connection of Gladys.',
    fr: "L'adresse publique ne peut pas être lue : vérifiez la connexion internet de Gladys.",
    de: 'Die öffentliche Adresse kann nicht gelesen werden: Prüfe die Internetverbindung von Gladys.',
    es: 'No se puede leer la dirección pública: compruebe la conexión a internet de Gladys.',
  },
  noAddress6: {
    en: 'The public IPv6 cannot be read: the Docker network of Gladys may have no IPv6.',
    fr: "L'IPv6 publique ne peut pas être lue : le réseau Docker de Gladys n'a peut-être pas d'IPv6.",
    de: 'Die öffentliche IPv6 kann nicht gelesen werden: Das Docker-Netz von Gladys hat vielleicht kein IPv6.',
    es: 'No se puede leer la IPv6 pública: puede que la red Docker de Gladys no tenga IPv6.',
  },
};

// The "Update now" report (action, widget toast, scene action error).
export const REPORT_TEXT = {
  en: {
    done: (ok, total) => `Route 53: ${ok} of ${total} name(s) up to date.`,
    failed: (failed, reason) => `Route 53: ${failed} name(s) not updated: ${reason}.`,
    busy: 'Route 53: an update was just sent, try again in a minute.',
  },
  fr: {
    done: (ok, total) => `Route 53 : ${ok} nom(s) sur ${total} à jour.`,
    failed: (failed, reason) => `Route 53 : ${failed} nom(s) non mis à jour : ${reason}.`,
    busy: 'Route 53 : une mise à jour vient de partir, réessayez dans une minute.',
  },
  de: {
    done: (ok, total) => `Route 53: ${ok} von ${total} Name(n) aktuell.`,
    failed: (failed, reason) => `Route 53: ${failed} Name(n) nicht aktualisiert: ${reason}.`,
    busy: 'Route 53: Gerade wurde ein Update gesendet, versuche es in einer Minute erneut.',
  },
  es: {
    done: (ok, total) => `Route 53: ${ok} de ${total} nombre(s) al día.`,
    failed: (failed, reason) => `Route 53: ${failed} nombre(s) sin actualizar: ${reason}.`,
    busy: 'Route 53: se acaba de enviar una actualización, inténtelo dentro de un minuto.',
  },
};

/** "2026-12-03 14:05", in the time zone of Gladys (TZ). */
export function formatDate(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
