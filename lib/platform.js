// Type de téléphone, pour adapter les textes (Face ID sur iPhone, empreinte sur Android…).
const ua = navigator.userAgent || '';
export const ANDROID = /android/i.test(ua);
export const IOS = !ANDROID && (/iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

// Déverrouillage biométrique (clé d'accès WebAuthn de l'appareil).
export const BIO = IOS
  ? { nom: 'Face ID', avec: 'avec Face ID', activer: 'Activer Face ID', active: 'Face ID activé.', etCode: 'Face ID et code', court: 'Face ID', echec: 'Face ID n’a pas abouti' }
  : ANDROID
    ? { nom: 'l’empreinte', avec: 'avec l’empreinte', activer: 'Activer l’empreinte (ou le visage)', active: 'Empreinte activée.', etCode: 'Empreinte et code', court: 'Empreinte', echec: 'L’empreinte n’a pas abouti' }
    : { nom: 'la biométrie', avec: 'avec la biométrie', activer: 'Activer la biométrie', active: 'Biométrie activée.', etCode: 'Biométrie et code', court: 'Biométrie', echec: 'La biométrie n’a pas abouti' };

// Où enregistrer un fichier partagé.
export const RANGER = IOS
  ? { secours: 'Fichiers → OneDrive ou Google Drive', okSecours: 'Fichier prêt. Choisissez « Enregistrer dans Fichiers », puis OneDrive ou Google Drive.', okExcel: 'Classeur prêt : ouvrez-le dans Excel ou enregistrez-le dans Fichiers.' }
  : { secours: 'Partager → Drive, OneDrive, e-mail…', okSecours: 'Fichier prêt. Choisissez Drive, OneDrive ou une autre appli pour l’enregistrer.', okExcel: 'Classeur prêt : ouvrez-le dans Excel ou Google Sheets, ou enregistrez-le dans Drive.' };
