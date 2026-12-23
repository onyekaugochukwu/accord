import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setFormatLocale } from './lib/format';

export type Locale = 'en' | 'es' | 'fr' | 'ar';

const supported: Locale[] = ['en', 'es', 'fr', 'ar'];

const en = {
  'app.loading': 'Loading Accord…',
  'app.unreachableTitle': 'Accord is not reachable',
  'app.unreachableBody': 'The API did not respond. Check that the server is running, then retry.',
  'app.retry': 'Retry',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.close': 'Close',
  'common.delete': 'Delete',
  'common.search': 'Search',
  'common.retry': 'Retry',
  'common.loading': 'Loading…',
  'auth.welcome': 'Welcome back',
  'auth.signInSubtitle': 'Sign in to keep your team’s knowledge moving.',
  'auth.email': 'Email',
  'auth.password': 'Password',
  'auth.signIn': 'Sign in',
  'auth.signingIn': 'Signing in…',
  'auth.forgotPassword': 'Forgot password?',
  'auth.createAccount': 'Create account',
  'auth.haveAccount': 'Already have an account? Sign in',
  'auth.name': 'Full name',
  'auth.inviteCode': 'Invite code',
  'auth.register': 'Create account',
  'auth.registering': 'Creating account…',
  'auth.registerSubtitle': 'Join your team’s workspace.',
  'auth.resetTitle': 'Reset your password',
  'auth.resetSubtitle': 'We will email you a secure reset link.',
  'auth.sendReset': 'Send reset link',
  'auth.sending': 'Sending…',
  'auth.backToSignIn': 'Back to sign in',
  'auth.resetSent': 'If that email exists, a reset link is on its way.',
  'auth.newPassword': 'New password',
  'auth.confirmPassword': 'Confirm new password',
  'auth.updatePassword': 'Update password',
  'auth.verifyTitle': 'Verify your email',
  'auth.verifyBody': 'Open the link we emailed you to finish setting up your account.',
  'auth.verifyPendingTitle': 'Check your inbox',
  'auth.verifyPendingBody': 'We sent a verification link to your email. It may take a minute to arrive.',
  'auth.resend': 'Resend verification email',
  'auth.resendSent': 'Verification email sent.',
  'auth.workspaceDisabled': 'This workspace is suspended.',
  'auth.chooseWorkspace': 'Choose a workspace',
  'auth.chooseWorkspaceBody': 'This email belongs to more than one workspace on this server.',
  'auth.sso': 'Continue with SSO',
  'auth.mfaTitle': 'Two-factor authentication',
  'auth.mfaBody': 'Enter the six-digit code from your authenticator app.',
  'auth.mfaCode': 'Authentication code',
  'auth.verify': 'Verify',
  'auth.useRecovery': 'Use a recovery code',
  'auth.recoveryCode': 'Recovery code',
  'nav.searchPlaceholder': 'Search channels · Enter for all',
  'nav.filterAria': 'Filter channels or search everything',
  'nav.notifications': 'Notifications',
  'nav.answers': 'Answer library',
  'nav.events': 'Events',
  'nav.triage': 'AI triage',
  'nav.kb': 'Knowledge base',
  'nav.channels': 'Channels',
  'nav.directMessages': 'Direct messages',
  'nav.noChannels': 'No channels match.',
  'nav.newChannel': 'Create channel',
  'nav.newDm': 'Start a direct message',
  'nav.newMessage': 'New message',
  'nav.createWorkspace': 'Create workspace',
  'nav.currentWorkspace': '(current)',
  'nav.workspaces': 'Workspaces',
  'nav.skip': 'Skip to main content',
  'nav.closeChannels': 'Close channels',
  'nav.reconnecting': 'Reconnecting to Accord…',
  'nav.install': 'Install app',
  'nav.settings': 'Settings',
  'nav.logout': 'Sign out',
  'nav.lock': 'self-hosted',
  'settings.title': 'Settings',
  'settings.profile': 'Profile',
  'settings.language': 'Language',
  'settings.languageHelp': 'Choose the language for the interface. Dates and numbers follow it too.',
  'settings.displayName': 'Display name',
  'settings.avatar': 'Avatar',
  'settings.profileUpdated': 'Profile updated.',
  'settings.workspace': 'Workspace',
  'settings.members': 'Members',
  'settings.ai': 'AI & providers',
  'settings.rules': 'AI rules',
  'settings.groups': 'Groups',
  'settings.sso': 'SSO',
  'settings.email': 'Email',
  'settings.quality': 'Quality',
  'settings.evals': 'Evals',
  'settings.audit': 'Audit log',
  'channel.members': 'Members',
  'channel.pins': 'Pins',
  'channel.search': 'Search',
  'channel.settings': 'Channel settings',
  'channel.noTopic': 'Add a topic so everyone knows what belongs here.',
  'channel.empty': 'No messages yet. Start the conversation.',
  'composer.placeholder': 'Message #{channel}',
  'composer.send': 'Send',
  'composer.attach': 'Attach a file',
  'message.reply': 'Reply',
  'message.edit': 'Edit',
  'message.delete': 'Delete',
  'message.pin': 'Pin',
  'message.unpin': 'Unpin',
  'message.copy': 'Copy',
  'message.thread': 'Thread',
  'message.today': 'Today',
  'message.yesterday': 'Yesterday',
  'time.justNow': 'just now',
  'time.minAgo': '{count} min ago',
  'time.hAgo': '{count}h ago',
  'time.dAgo': '{count}d ago',
};

type Dictionary = Record<string, string>;
const es: Dictionary = {
  'app.loading': 'Cargando Accord…',
  'app.unreachableTitle': 'No se puede acceder a Accord',
  'app.unreachableBody': 'La API no respondió. Comprueba que el servidor esté activo e inténtalo de nuevo.',
  'app.retry': 'Reintentar',
  'common.cancel': 'Cancelar',
  'common.save': 'Guardar',
  'common.close': 'Cerrar',
  'common.delete': 'Eliminar',
  'common.search': 'Buscar',
  'common.retry': 'Reintentar',
  'common.loading': 'Cargando…',
  'auth.welcome': 'Bienvenido de nuevo',
  'auth.signInSubtitle': 'Inicia sesión para que el conocimiento de tu equipo siga fluyendo.',
  'auth.email': 'Correo electrónico',
  'auth.password': 'Contraseña',
  'auth.signIn': 'Iniciar sesión',
  'auth.signingIn': 'Iniciando sesión…',
  'auth.forgotPassword': '¿Olvidaste tu contraseña?',
  'auth.createAccount': 'Crear cuenta',
  'auth.haveAccount': '¿Ya tienes una cuenta? Inicia sesión',
  'auth.name': 'Nombre completo',
  'auth.inviteCode': 'Código de invitación',
  'auth.register': 'Crear cuenta',
  'auth.registering': 'Creando cuenta…',
  'auth.registerSubtitle': 'Únete al espacio de trabajo de tu equipo.',
  'auth.resetTitle': 'Restablece tu contraseña',
  'auth.resetSubtitle': 'Te enviaremos un enlace seguro por correo.',
  'auth.sendReset': 'Enviar enlace',
  'auth.sending': 'Enviando…',
  'auth.backToSignIn': 'Volver a iniciar sesión',
  'auth.resetSent': 'Si ese correo existe, el enlace va en camino.',
  'auth.newPassword': 'Nueva contraseña',
  'auth.confirmPassword': 'Confirma la nueva contraseña',
  'auth.updatePassword': 'Actualizar contraseña',
  'auth.verifyTitle': 'Verifica tu correo',
  'auth.verifyBody': 'Abre el enlace que te enviamos para terminar de configurar tu cuenta.',
  'auth.verifyPendingTitle': 'Revisa tu bandeja de entrada',
  'auth.verifyPendingBody': 'Enviamos un enlace de verificación a tu correo. Puede tardar un minuto.',
  'auth.resend': 'Reenviar verificación',
  'auth.resendSent': 'Correo de verificación enviado.',
  'auth.workspaceDisabled': 'Este espacio de trabajo está suspendido.',
  'auth.chooseWorkspace': 'Elige un espacio de trabajo',
  'auth.chooseWorkspaceBody': 'Este correo pertenece a más de un espacio de trabajo en este servidor.',
  'auth.sso': 'Continuar con SSO',
  'auth.mfaTitle': 'Autenticación de dos factores',
  'auth.mfaBody': 'Introduce el código de seis dígitos de tu aplicación de autenticación.',
  'auth.mfaCode': 'Código de autenticación',
  'auth.verify': 'Verificar',
  'auth.useRecovery': 'Usar un código de recuperación',
  'auth.recoveryCode': 'Código de recuperación',
  'nav.searchPlaceholder': 'Buscar canales · Intro para todo',
  'nav.filterAria': 'Filtrar canales o buscar en todo',
  'nav.notifications': 'Notificaciones',
  'nav.answers': 'Biblioteca de respuestas',
  'nav.events': 'Eventos',
  'nav.triage': 'Triaje con IA',
  'nav.kb': 'Base de conocimiento',
  'nav.channels': 'Canales',
  'nav.directMessages': 'Mensajes directos',
  'nav.noChannels': 'Ningún canal coincide.',
  'nav.newChannel': 'Crear canal',
  'nav.newDm': 'Iniciar un mensaje directo',
  'nav.newMessage': 'Nuevo mensaje',
  'nav.createWorkspace': 'Crear espacio de trabajo',
  'nav.currentWorkspace': '(actual)',
  'nav.workspaces': 'Espacios de trabajo',
  'nav.skip': 'Ir al contenido principal',
  'nav.closeChannels': 'Cerrar canales',
  'nav.reconnecting': 'Reconectando con Accord…',
  'nav.install': 'Instalar aplicación',
  'nav.settings': 'Ajustes',
  'nav.logout': 'Cerrar sesión',
  'nav.lock': 'autoalojado',
  'settings.title': 'Ajustes',
  'settings.profile': 'Perfil',
  'settings.language': 'Idioma',
  'settings.languageHelp': 'Elige el idioma de la interfaz. Las fechas y números también lo seguirán.',
  'settings.displayName': 'Nombre visible',
  'settings.avatar': 'Avatar',
  'settings.profileUpdated': 'Perfil actualizado.',
  'settings.workspace': 'Espacio de trabajo',
  'settings.members': 'Miembros',
  'settings.ai': 'IA y proveedores',
  'settings.rules': 'Reglas de IA',
  'settings.groups': 'Grupos',
  'settings.sso': 'SSO',
  'settings.email': 'Correo',
  'settings.quality': 'Calidad',
  'settings.evals': 'Evaluaciones',
  'settings.audit': 'Registro de auditoría',
  'channel.members': 'Miembros',
  'channel.pins': 'Fijados',
  'channel.search': 'Buscar',
  'channel.settings': 'Ajustes del canal',
  'channel.noTopic': 'Añade un tema para que todos sepan qué va aquí.',
  'channel.empty': 'Aún no hay mensajes. Inicia la conversación.',
  'composer.placeholder': 'Mensaje en #{channel}',
  'composer.send': 'Enviar',
  'composer.attach': 'Adjuntar archivo',
  'message.reply': 'Responder',
  'message.edit': 'Editar',
  'message.delete': 'Eliminar',
  'message.pin': 'Fijar',
  'message.unpin': 'Quitar',
  'message.copy': 'Copiar',
  'message.thread': 'Hilo',
  'message.today': 'Hoy',
  'message.yesterday': 'Ayer',
  'time.justNow': 'ahora mismo',
  'time.minAgo': 'hace {count} min',
  'time.hAgo': 'hace {count} h',
  'time.dAgo': 'hace {count} d',
};
const fr: Dictionary = {
  'app.loading': 'Chargement d’Accord…',
  'app.unreachableTitle': 'Accord est injoignable',
  'app.unreachableBody': 'L’API n’a pas répondu. Vérifiez que le serveur est démarré, puis réessayez.',
  'app.retry': 'Réessayer',
  'common.cancel': 'Annuler',
  'common.save': 'Enregistrer',
  'common.close': 'Fermer',
  'common.delete': 'Supprimer',
  'common.search': 'Rechercher',
  'common.retry': 'Réessayer',
  'common.loading': 'Chargement…',
  'auth.welcome': 'Bon retour',
  'auth.signInSubtitle': 'Connectez-vous pour faire avancer les connaissances de votre équipe.',
  'auth.email': 'E-mail',
  'auth.password': 'Mot de passe',
  'auth.signIn': 'Se connecter',
  'auth.signingIn': 'Connexion…',
  'auth.forgotPassword': 'Mot de passe oublié ?',
  'auth.createAccount': 'Créer un compte',
  'auth.haveAccount': 'Vous avez déjà un compte ? Connectez-vous',
  'auth.name': 'Nom complet',
  'auth.inviteCode': 'Code d’invitation',
  'auth.register': 'Créer un compte',
  'auth.registering': 'Création du compte…',
  'auth.registerSubtitle': 'Rejoignez l’espace de travail de votre équipe.',
  'auth.resetTitle': 'Réinitialiser votre mot de passe',
  'auth.resetSubtitle': 'Nous vous enverrons un lien sécurisé par e-mail.',
  'auth.sendReset': 'Envoyer le lien',
  'auth.sending': 'Envoi…',
  'auth.backToSignIn': 'Revenir à la connexion',
  'auth.resetSent': 'Si cet e-mail existe, un lien est en route.',
  'auth.newPassword': 'Nouveau mot de passe',
  'auth.confirmPassword': 'Confirmer le nouveau mot de passe',
  'auth.updatePassword': 'Mettre à jour le mot de passe',
  'auth.verifyTitle': 'Vérifiez votre e-mail',
  'auth.verifyBody': 'Ouvrez le lien envoyé par e-mail pour terminer la configuration de votre compte.',
  'auth.verifyPendingTitle': 'Consultez votre boîte de réception',
  'auth.verifyPendingBody': 'Nous avons envoyé un lien de vérification. Cela peut prendre une minute.',
  'auth.resend': 'Renvoyer l’e-mail de vérification',
  'auth.resendSent': 'E-mail de vérification envoyé.',
  'auth.workspaceDisabled': 'Cet espace de travail est suspendu.',
  'auth.chooseWorkspace': 'Choisissez un espace de travail',
  'auth.chooseWorkspaceBody': 'Cet e-mail appartient à plusieurs espaces de travail sur ce serveur.',
  'auth.sso': 'Continuer avec SSO',
  'auth.mfaTitle': 'Authentification à deux facteurs',
  'auth.mfaBody': 'Saisissez le code à six chiffres de votre application d’authentification.',
  'auth.mfaCode': 'Code d’authentification',
  'auth.verify': 'Vérifier',
  'auth.useRecovery': 'Utiliser un code de récupération',
  'auth.recoveryCode': 'Code de récupération',
  'nav.searchPlaceholder': 'Rechercher des canaux · Entrée pour tout',
  'nav.filterAria': 'Filtrer les canaux ou tout rechercher',
  'nav.notifications': 'Notifications',
  'nav.answers': 'Bibliothèque de réponses',
  'nav.events': 'Événements',
  'nav.triage': 'Tri IA',
  'nav.kb': 'Base de connaissances',
  'nav.channels': 'Canaux',
  'nav.directMessages': 'Messages directs',
  'nav.noChannels': 'Aucun canal ne correspond.',
  'nav.newChannel': 'Créer un canal',
  'nav.newDm': 'Démarrer un message direct',
  'nav.newMessage': 'Nouveau message',
  'nav.createWorkspace': 'Créer un espace de travail',
  'nav.currentWorkspace': '(actuel)',
  'nav.workspaces': 'Espaces de travail',
  'nav.skip': 'Aller au contenu principal',
  'nav.closeChannels': 'Fermer les canaux',
  'nav.reconnecting': 'Reconnexion à Accord…',
  'nav.install': 'Installer l’application',
  'nav.settings': 'Paramètres',
  'nav.logout': 'Se déconnecter',
  'nav.lock': 'auto-hébergé',
  'settings.title': 'Paramètres',
  'settings.profile': 'Profil',
  'settings.language': 'Langue',
  'settings.languageHelp': 'Choisissez la langue de l’interface. Les dates et les nombres suivent aussi.',
  'settings.displayName': 'Nom affiché',
  'settings.avatar': 'Avatar',
  'settings.profileUpdated': 'Profil mis à jour.',
  'settings.workspace': 'Espace de travail',
  'settings.members': 'Membres',
  'settings.ai': 'IA et fournisseurs',
  'settings.rules': 'Règles IA',
  'settings.groups': 'Groupes',
  'settings.sso': 'SSO',
  'settings.email': 'E-mail',
  'settings.quality': 'Qualité',
  'settings.evals': 'Évaluations',
  'settings.audit': 'Journal d’audit',
  'channel.members': 'Membres',
  'channel.pins': 'Épinglés',
  'channel.search': 'Rechercher',
  'channel.settings': 'Paramètres du canal',
  'channel.noTopic': 'Ajoutez un sujet pour que chacun sache ce qui va ici.',
  'channel.empty': 'Pas encore de messages. Lancez la conversation.',
  'composer.placeholder': 'Message dans #{channel}',
  'composer.send': 'Envoyer',
  'composer.attach': 'Joindre un fichier',
  'message.reply': 'Répondre',
  'message.edit': 'Modifier',
  'message.delete': 'Supprimer',
  'message.pin': 'Épingler',
  'message.unpin': 'Désépingler',
  'message.copy': 'Copier',
  'message.thread': 'Fil',
  'message.today': 'Aujourd’hui',
  'message.yesterday': 'Hier',
  'time.justNow': 'à l’instant',
  'time.minAgo': 'il y a {count} min',
  'time.hAgo': 'il y a {count} h',
  'time.dAgo': 'il y a {count} j',
};
const ar: Dictionary = {
  'app.loading': 'جارٍ تحميل Accord…',
  'app.unreachableTitle': 'تعذّر الوصول إلى Accord',
  'app.unreachableBody': 'لم تستجب واجهة البرمجة. تأكد من تشغيل الخادم ثم أعد المحاولة.',
  'app.retry': 'إعادة المحاولة',
  'common.cancel': 'إلغاء',
  'common.save': 'حفظ',
  'common.close': 'إغلاق',
  'common.delete': 'حذف',
  'common.search': 'بحث',
  'common.retry': 'إعادة المحاولة',
  'common.loading': 'جارٍ التحميل…',
  'auth.welcome': 'مرحبًا بعودتك',
  'auth.signInSubtitle': 'سجّل الدخول لمواصلة تدفق معرفة فريقك.',
  'auth.email': 'البريد الإلكتروني',
  'auth.password': 'كلمة المرور',
  'auth.signIn': 'تسجيل الدخول',
  'auth.signingIn': 'جارٍ تسجيل الدخول…',
  'auth.forgotPassword': 'نسيت كلمة المرور؟',
  'auth.createAccount': 'إنشاء حساب',
  'auth.haveAccount': 'لديك حساب بالفعل؟ سجّل الدخول',
  'auth.name': 'الاسم الكامل',
  'auth.inviteCode': 'رمز الدعوة',
  'auth.register': 'إنشاء حساب',
  'auth.registering': 'جارٍ إنشاء الحساب…',
  'auth.registerSubtitle': 'انضم إلى مساحة عمل فريقك.',
  'auth.resetTitle': 'إعادة تعيين كلمة المرور',
  'auth.resetSubtitle': 'سنرسل إليك رابطًا آمنًا عبر البريد.',
  'auth.sendReset': 'إرسال رابط الإعادة',
  'auth.sending': 'جارٍ الإرسال…',
  'auth.backToSignIn': 'العودة لتسجيل الدخول',
  'auth.resetSent': 'إذا كان هذا البريد موجودًا، فالرابط في طريقه إليك.',
  'auth.newPassword': 'كلمة المرور الجديدة',
  'auth.confirmPassword': 'تأكيد كلمة المرور الجديدة',
  'auth.updatePassword': 'تحديث كلمة المرور',
  'auth.verifyTitle': 'تحقق من بريدك الإلكتروني',
  'auth.verifyBody': 'افتح الرابط الذي أرسلناه لإكمال إعداد حسابك.',
  'auth.verifyPendingTitle': 'تحقق من صندوق الوارد',
  'auth.verifyPendingBody': 'أرسلنا رابط تحقق إلى بريدك. قد يستغرق دقيقة.',
  'auth.resend': 'إعادة إرسال رسالة التحقق',
  'auth.resendSent': 'تم إرسال رسالة التحقق.',
  'auth.workspaceDisabled': 'مساحة العمل هذه موقوفة.',
  'auth.chooseWorkspace': 'اختر مساحة عمل',
  'auth.chooseWorkspaceBody': 'هذا البريد ينتمي إلى أكثر من مساحة عمل على هذا الخادم.',
  'auth.sso': 'المتابعة عبر SSO',
  'auth.mfaTitle': 'المصادقة الثنائية',
  'auth.mfaBody': 'أدخل الرمز المكوّن من ستة أرقام من تطبيق المصادقة.',
  'auth.mfaCode': 'رمز المصادقة',
  'auth.verify': 'تحقق',
  'auth.useRecovery': 'استخدام رمز استرداد',
  'auth.recoveryCode': 'رمز الاسترداد',
  'nav.searchPlaceholder': 'ابحث في القنوات · Enter للبحث الشامل',
  'nav.filterAria': 'تصفية القنوات أو البحث في الكل',
  'nav.notifications': 'الإشعارات',
  'nav.answers': 'مكتبة الإجابات',
  'nav.events': 'الأحداث',
  'nav.triage': 'الفرز بالذكاء الاصطناعي',
  'nav.kb': 'قاعدة المعرفة',
  'nav.channels': 'القنوات',
  'nav.directMessages': 'الرسائل المباشرة',
  'nav.noChannels': 'لا توجد قنوات مطابقة.',
  'nav.newChannel': 'إنشاء قناة',
  'nav.newDm': 'بدء رسالة مباشرة',
  'nav.newMessage': 'رسالة جديدة',
  'nav.createWorkspace': 'إنشاء مساحة عمل',
  'nav.currentWorkspace': '(الحالية)',
  'nav.workspaces': 'مساحات العمل',
  'nav.skip': 'الانتقال إلى المحتوى الرئيسي',
  'nav.closeChannels': 'إغلاق القنوات',
  'nav.reconnecting': 'جارٍ إعادة الاتصال بـ Accord…',
  'nav.install': 'تثبيت التطبيق',
  'nav.settings': 'الإعدادات',
  'nav.logout': 'تسجيل الخروج',
  'nav.lock': 'استضافة ذاتية',
  'settings.title': 'الإعدادات',
  'settings.profile': 'الملف الشخصي',
  'settings.language': 'اللغة',
  'settings.languageHelp': 'اختر لغة الواجهة. تتبعها التواريخ والأرقام أيضًا.',
  'settings.displayName': 'الاسم المعروض',
  'settings.avatar': 'الصورة الرمزية',
  'settings.profileUpdated': 'تم تحديث الملف الشخصي.',
  'settings.workspace': 'مساحة العمل',
  'settings.members': 'الأعضاء',
  'settings.ai': 'الذكاء الاصطناعي والمزودون',
  'settings.rules': 'قواعد الذكاء الاصطناعي',
  'settings.groups': 'المجموعات',
  'settings.sso': 'SSO',
  'settings.email': 'البريد',
  'settings.quality': 'الجودة',
  'settings.evals': 'التقييمات',
  'settings.audit': 'سجل التدقيق',
  'channel.members': 'الأعضاء',
  'channel.pins': 'المثبتة',
  'channel.search': 'بحث',
  'channel.settings': 'إعدادات القناة',
  'channel.noTopic': 'أضف موضوعًا ليعرف الجميع ما يخص هذه القناة.',
  'channel.empty': 'لا رسائل بعد. ابدأ المحادثة.',
  'composer.placeholder': 'رسالة في #{channel}',
  'composer.send': 'إرسال',
  'composer.attach': 'إرفاق ملف',
  'message.reply': 'رد',
  'message.edit': 'تعديل',
  'message.delete': 'حذف',
  'message.pin': 'تثبيت',
  'message.unpin': 'إلغاء التثبيت',
  'message.copy': 'نسخ',
  'message.thread': 'خيط',
  'message.today': 'اليوم',
  'message.yesterday': 'أمس',
  'time.justNow': 'الآن',
  'time.minAgo': 'قبل {count} دقيقة',
  'time.hAgo': 'قبل {count} ساعة',
  'time.dAgo': 'قبل {count} يوم',
};

const extra: Dictionary = {
  'channel.private': 'Private',
  'channel.announcements': 'Announcements',
  'channel.aiDrafts': 'AI drafts · admin approval',
  'channel.activeNow': 'Active now',
  'channel.offline': 'Offline',
  'channel.directMessage': 'Direct message',
  'channel.loadEarlier': 'Load earlier messages',
  'channel.loadingConversation': 'Loading conversation…',
  'channel.introDm': 'This is the beginning of your direct message history. Attachments remain on your device.',
  'channel.introQuestions': 'Ask a question and tag an admin. If Accord AI finds relevant knowledge, it drafts an answer for an admin to review — nothing is posted automatically.',
  'channel.introChannel': 'This is the very beginning of the channel. Say hello, or share what you are working on.',
  'channel.schedule': 'Schedule announcement',
  'channel.pinned': 'Pinned messages',
  'channel.workspaceMembers': 'Workspace members',
  'composer.placeholderDm': 'Message {name}',
  'composer.attachmentsStored': 'Files are stored on the server for everyone who can read this channel.',
  'composer.attach': 'Attach a file',
  'composer.emoji': 'Emoji',
  'message.isTyping': 'is typing',
  'nav.language': 'Language',
  'nav.members': 'Members',
  'nav.noConversations': 'No conversations yet.',
  'channel.announcementsPosted': 'Announcements are posted by workspace admins. You can acknowledge them.',
  'auth.disabledBanner': 'This workspace is disabled. Members cannot access it; an admin can sign in to re-enable it.',
  'message.openQuestion': 'Open question',
  'message.answered': 'Answered',
  'message.resolved': 'Resolved',
  'message.didHelp': 'Did this answer help?',
  'message.replyThread': 'Reply in thread',
  'message.moreActions': 'More actions',
  'message.editMessage': 'Edit message',
  'message.editResponse': 'Edit response',
  'message.reopen': 'Reopen question',
  'message.markResolved': 'Mark resolved',
  'message.pinMessage': 'Pin message',
  'message.unpinMessage': 'Unpin message',
  'message.copyText': 'Copy text',
  'message.deleteMessage': 'Delete message',
  'message.deleteResponse': 'Delete response',
  'message.acknowledge': 'Acknowledge',
  'message.acknowledged': 'Acknowledged',
  'auth.signInTo': 'Sign in to {workspace}',
  'auth.joinWorkspace': 'Join the workspace',
  'auth.pleaseWait': 'Please wait…',
  'auth.verifying': 'Verifying…',
  'auth.verifyAndSignIn': 'Verify and sign in',
  'auth.invalidResetLink': 'Invalid reset link',
  'auth.invalidResetBody': 'This link is missing its reset token. Request a new password-reset email.',
  'auth.passwordUpdated': 'Password updated',
  'auth.passwordUpdatedBody': 'All previous sessions have been signed out. You can now sign in with your new password.',
  'auth.chooseNewPassword': 'Choose a new password',
  'auth.resetLinkHelp': 'This link can be used once and expires 60 minutes after it was requested.',
  'auth.updating': 'Updating…',
  'auth.verifyEmailToContinue': 'Verify your email to continue',
  'auth.verifyEmailSent': 'We sent a verification link to your email for {workspace}. Open it, then come back here.',
  'auth.continue': 'Continue',
  'auth.emailVerification': 'Email verification',
  'auth.workspaceDisabledBadge': 'Workspace disabled',
  'auth.workspaceDisabledTitle': '{workspace} is disabled',
  'auth.reEnable': 'Re-enable workspace',
  'auth.reEnabling': 'Re-enabling…',
  'auth.selfHostedNote': 'Self-hosted on your own VPS or home server. No vendor account required.',
  'auth.setupTitle': 'Set up your workspace',
  'auth.setupBody': 'Create the first admin account for this server.',
  'auth.workspaceName': 'Workspace name',
  'auth.yourName': 'Your name',
  'auth.creatingWorkspace': 'Creating workspace…',
  'auth.createWorkspace': 'Create workspace',
};
Object.assign(en, extra);

Object.assign(es, {
  'thread.title': 'Hilo', 'thread.close': 'Cerrar hilo', 'thread.empty': 'Aún no hay respuestas. Inicia la conversación.', 'thread.notFound': 'Hilo no encontrado.', 'thread.reply': 'Responder…',
  'search.title': 'Buscar', 'search.subtitle': 'Busca mensajes y respuestas aprobadas en los canales a los que tienes acceso.', 'search.placeholder': 'Buscar mensajes y respuestas…', 'search.noMessages': 'No hay mensajes coincidentes.', 'search.noAnswers': 'No hay respuestas aprobadas coincidentes.', 'search.button': 'Buscar',
  'notifications.title': 'Notificaciones', 'notifications.subtitle': 'Menciones, respuestas, respuestas aprobadas y solicitudes de revisión.',
  'pins.title': 'Fijados en #{channel}', 'pins.empty': 'No hay mensajes fijados en este canal.',
  'answers.title': 'Biblioteca de respuestas', 'answers.subtitle': 'Respuestas aprobadas por administradores. Aquí solo se muestra contenido aprobado.', 'answers.placeholder': 'Buscar respuestas aprobadas…', 'answers.empty': 'Aún no hay respuestas aprobadas. Aparecerán aquí después de que un administrador apruebe un borrador de IA o responda una pregunta.',
  'events.title': 'Eventos', 'events.subtitle': 'Agenda compartida, horas de oficina, sesiones o plazos.', 'events.upcoming': 'Próximos', 'events.empty': 'No hay eventos próximos.', 'events.delete': 'Eliminar evento',
  'settings.workspaceSettings': 'Ajustes del espacio de trabajo', 'settings.workspaceSettingsSubtitle': 'Proveedores, protecciones, miembros, correo y almacenamiento.', 'settings.profileSubtitle': 'Tu perfil.',
});
Object.assign(fr, {
  'thread.title': 'Fil', 'thread.close': 'Fermer le fil', 'thread.empty': 'Pas encore de réponses. Lancez la conversation.', 'thread.notFound': 'Fil introuvable.', 'thread.reply': 'Répondre…',
  'search.title': 'Rechercher', 'search.subtitle': 'Recherchez des messages et des réponses approuvées dans les canaux auxquels vous avez accès.', 'search.placeholder': 'Rechercher messages et réponses…', 'search.noMessages': 'Aucun message correspondant.', 'search.noAnswers': 'Aucune réponse approuvée correspondante.', 'search.button': 'Rechercher',
  'notifications.title': 'Notifications', 'notifications.subtitle': 'Mentions, réponses, réponses approuvées et demandes de relecture.',
  'pins.title': 'Épinglés dans #{channel}', 'pins.empty': 'Aucun message épinglé dans ce canal.',
  'answers.title': 'Bibliothèque de réponses', 'answers.subtitle': 'Réponses approuvées par les administrateurs. Seul le contenu approuvé est affiché ici.', 'answers.placeholder': 'Rechercher des réponses approuvées…', 'answers.empty': 'Pas encore de réponses approuvées. Elles apparaîtront après qu’un administrateur a approuvé un brouillon IA ou répondu à une question.',
  'events.title': 'Événements', 'events.subtitle': 'Agenda partagé, permanences, sessions ou échéances.', 'events.upcoming': 'À venir', 'events.empty': 'Aucun événement à venir.', 'events.delete': 'Supprimer l’événement',
  'settings.workspaceSettings': 'Paramètres de l’espace de travail', 'settings.workspaceSettingsSubtitle': 'Fournisseurs, garde-fous, membres, e-mail et stockage.', 'settings.profileSubtitle': 'Votre profil.',
});
Object.assign(ar, {
  'thread.title': 'خيط', 'thread.close': 'إغلاق الخيط', 'thread.empty': 'لا ردود بعد. ابدأ المحادثة.', 'thread.notFound': 'الخيط غير موجود.', 'thread.reply': 'رد…',
  'search.title': 'بحث', 'search.subtitle': 'ابحث في الرسائل والإجابات المعتمدة ضمن القنوات التي يمكنك الوصول إليها.', 'search.placeholder': 'ابحث في الرسائل والإجابات…', 'search.noMessages': 'لا رسائل مطابقة.', 'search.noAnswers': 'لا إجابات معتمدة مطابقة.', 'search.button': 'بحث',
  'notifications.title': 'الإشعارات', 'notifications.subtitle': 'الإشارات والردود والإجابات المعتمدة وطلبات المراجعة.',
  'pins.title': 'المثبتة في #{channel}', 'pins.empty': 'لا رسائل مثبتة في هذه القناة.',
  'answers.title': 'مكتبة الإجابات', 'answers.subtitle': 'إجابات معتمدة من المشرفين. يُعرض هنا المحتوى المعتمد فقط.', 'answers.placeholder': 'ابحث في الإجابات المعتمدة…', 'answers.empty': 'لا إجابات معتمدة بعد. ستظهر هنا بعد أن يعتمد مشرف مسودة ذكاء اصطناعي أو يجيب عن سؤال.',
  'events.title': 'الأحداث', 'events.subtitle': 'جدول مشترك أو ساعات مكتبية أو جلسات أو مواعيد نهائية.', 'events.upcoming': 'القادمة', 'events.empty': 'لا أحداث قادمة.', 'events.delete': 'حذف الحدث',
  'settings.workspaceSettings': 'إعدادات مساحة العمل', 'settings.workspaceSettingsSubtitle': 'المزودون والضوابط والأعضاء والبريد والتخزين.', 'settings.profileSubtitle': 'ملفك الشخصي.',
});


Object.assign(en, {
  'create.channel': 'Create a channel',
  'create.channelSubtitle': 'Channels are open to everyone in the workspace.',
  'create.dm': 'New message',
  'create.dmSubtitle': 'Pick one person for a DM, or several for a group conversation.',
  'create.channelSettings': '#{channel} settings',
  'kb.title': 'Knowledge base',
  'kb.subtitle': 'PDFs are stored on the server so citations can open them. Audio and video never leave the admin’s browser.',
  'triage.title': 'AI triage queue',
  'triage.subtitle': 'Drafts awaiting a reviewer. Nothing is visible to the asker until you approve it.',
  'schedule.title': 'Schedule announcement',
  'schedule.subtitle': '#{channel} · admins only',
});
Object.assign(es, {
  'create.channel': 'Crear un canal', 'create.channelSubtitle': 'Los canales están abiertos a todos en el espacio de trabajo.', 'create.dm': 'Nuevo mensaje', 'create.dmSubtitle': 'Elige una persona para un mensaje directo o varias para una conversación grupal.', 'create.channelSettings': 'Ajustes de #{channel}',
  'kb.title': 'Base de conocimiento', 'kb.subtitle': 'Los PDF se guardan en el servidor para que las citas puedan abrirlos. El audio y el vídeo nunca salen del navegador del administrador.',
  'triage.title': 'Cola de triaje con IA', 'triage.subtitle': 'Borradores esperando revisión. Nada es visible para quien pregunta hasta que lo apruebes.',
  'schedule.title': 'Programar anuncio', 'schedule.subtitle': '#{channel} · solo administradores',
});
Object.assign(fr, {
  'create.channel': 'Créer un canal', 'create.channelSubtitle': 'Les canaux sont ouverts à tous dans l’espace de travail.', 'create.dm': 'Nouveau message', 'create.dmSubtitle': 'Choisissez une personne pour un message direct, ou plusieurs pour une conversation de groupe.', 'create.channelSettings': 'Paramètres de #{channel}',
  'kb.title': 'Base de connaissances', 'kb.subtitle': 'Les PDF sont stockés sur le serveur pour que les citations puissent les ouvrir. L’audio et la vidéo ne quittent jamais le navigateur de l’administrateur.',
  'triage.title': 'File de tri IA', 'triage.subtitle': 'Brouillons en attente de relecture. Rien n’est visible pour la personne qui pose la question avant votre approbation.',
  'schedule.title': 'Programmer une annonce', 'schedule.subtitle': '#{channel} · administrateurs uniquement',
});
Object.assign(ar, {
  'create.channel': 'إنشاء قناة', 'create.channelSubtitle': 'القنوات متاحة للجميع في مساحة العمل.', 'create.dm': 'رسالة جديدة', 'create.dmSubtitle': 'اختر شخصًا لرسالة مباشرة، أو عدة أشخاص لمحادثة جماعية.', 'create.channelSettings': 'إعدادات #{channel}',
  'kb.title': 'قاعدة المعرفة', 'kb.subtitle': 'تُخزّن ملفات PDF على الخادم لتتمكن الاستشهادات من فتحها. لا يغادر الصوت والفيديو متصفح المشرف.',
  'triage.title': 'قائمة الفرز بالذكاء الاصطناعي', 'triage.subtitle': 'مسودات بانتظار المراجعة. لا يرى السائل شيئًا حتى تعتمدها.',
  'schedule.title': 'جدولة إعلان', 'schedule.subtitle': '#{channel} · للمشرفين فقط',
});


Object.assign(es, {
  'nav.members': 'Miembros', 'nav.noConversations': 'Aún no hay conversaciones.',
  'channel.announcementsPosted': 'Los administradores publican los anuncios. Puedes confirmarlos.',
  'auth.disabledBanner': 'Este espacio de trabajo está desactivado. Los miembros no pueden acceder; un administrador puede iniciar sesión para reactivarlo.',
});
Object.assign(fr, {
  'nav.members': 'Membres', 'nav.noConversations': 'Pas encore de conversations.',
  'channel.announcementsPosted': 'Les annonces sont publiées par les administrateurs. Vous pouvez les accuser réception.',
  'auth.disabledBanner': 'Cet espace de travail est désactivé. Les membres ne peuvent pas y accéder ; un administrateur peut se connecter pour le réactiver.',
});
Object.assign(ar, {
  'nav.members': 'الأعضاء', 'nav.noConversations': 'لا محادثات بعد.',
  'channel.announcementsPosted': 'ينشر المشرفون الإعلانات. يمكنك تأكيد الاطلاع عليها.',
  'auth.disabledBanner': 'مساحة العمل هذه معطلة. لا يمكن للأعضاء الوصول إليها؛ يمكن للمشرف تسجيل الدخول لإعادة تفعيلها.',
});


Object.assign(es, {
  'auth.signInTo': 'Iniciar sesión en {workspace}', 'auth.joinWorkspace': 'Unirse al espacio de trabajo',
  'auth.pleaseWait': 'Espera…', 'auth.verifying': 'Verificando…', 'auth.verifyAndSignIn': 'Verificar e iniciar sesión',
  'auth.invalidResetLink': 'Enlace de restablecimiento no válido', 'auth.invalidResetBody': 'A este enlace le falta el token. Solicita un nuevo correo de restablecimiento.',
  'auth.passwordUpdated': 'Contraseña actualizada', 'auth.passwordUpdatedBody': 'Se cerraron todas las sesiones anteriores. Ya puedes iniciar sesión con tu nueva contraseña.',
  'auth.chooseNewPassword': 'Elige una nueva contraseña', 'auth.resetLinkHelp': 'Este enlace se puede usar una vez y caduca 60 minutos después de solicitarlo.', 'auth.updating': 'Actualizando…',
  'auth.verifyEmailToContinue': 'Verifica tu correo para continuar', 'auth.verifyEmailSent': 'Enviamos un enlace de verificación a tu correo para {workspace}. Ábrelo y vuelve aquí.', 'auth.continue': 'Continuar', 'auth.emailVerification': 'Verificación de correo',
  'auth.workspaceDisabledBadge': 'Espacio de trabajo desactivado', 'auth.workspaceDisabledTitle': '{workspace} está desactivado', 'auth.reEnable': 'Reactivar espacio de trabajo', 'auth.reEnabling': 'Reactivando…',
  'auth.selfHostedNote': 'Autoalojado en tu propio VPS o servidor doméstico. No se requiere cuenta de proveedor.', 'auth.setupTitle': 'Configura tu espacio de trabajo', 'auth.setupBody': 'Crea la primera cuenta de administrador de este servidor.', 'auth.workspaceName': 'Nombre del espacio de trabajo', 'auth.yourName': 'Tu nombre', 'auth.creatingWorkspace': 'Creando espacio de trabajo…', 'auth.createWorkspace': 'Crear espacio de trabajo',
});
Object.assign(fr, {
  'auth.signInTo': 'Se connecter à {workspace}', 'auth.joinWorkspace': 'Rejoindre l’espace de travail',
  'auth.pleaseWait': 'Veuillez patienter…', 'auth.verifying': 'Vérification…', 'auth.verifyAndSignIn': 'Vérifier et se connecter',
  'auth.invalidResetLink': 'Lien de réinitialisation invalide', 'auth.invalidResetBody': 'Ce lien n’a pas de jeton. Demandez un nouvel e-mail de réinitialisation.',
  'auth.passwordUpdated': 'Mot de passe mis à jour', 'auth.passwordUpdatedBody': 'Toutes les sessions précédentes ont été déconnectées. Vous pouvez vous connecter avec votre nouveau mot de passe.',
  'auth.chooseNewPassword': 'Choisissez un nouveau mot de passe', 'auth.resetLinkHelp': 'Ce lien est utilisable une fois et expire 60 minutes après sa demande.', 'auth.updating': 'Mise à jour…',
  'auth.verifyEmailToContinue': 'Vérifiez votre e-mail pour continuer', 'auth.verifyEmailSent': 'Nous avons envoyé un lien de vérification à votre e-mail pour {workspace}. Ouvrez-le, puis revenez ici.', 'auth.continue': 'Continuer', 'auth.emailVerification': 'Vérification de l’e-mail',
  'auth.workspaceDisabledBadge': 'Espace de travail désactivé', 'auth.workspaceDisabledTitle': '{workspace} est désactivé', 'auth.reEnable': 'Réactiver l’espace de travail', 'auth.reEnabling': 'Réactivation…',
  'auth.selfHostedNote': 'Auto-hébergé sur votre propre VPS ou serveur domestique. Aucun compte fournisseur requis.', 'auth.setupTitle': 'Configurez votre espace de travail', 'auth.setupBody': 'Créez le premier compte administrateur de ce serveur.', 'auth.workspaceName': 'Nom de l’espace de travail', 'auth.yourName': 'Votre nom', 'auth.creatingWorkspace': 'Création de l’espace de travail…', 'auth.createWorkspace': 'Créer l’espace de travail',
});
Object.assign(ar, {
  'auth.signInTo': 'تسجيل الدخول إلى {workspace}', 'auth.joinWorkspace': 'الانضمام إلى مساحة العمل',
  'auth.pleaseWait': 'يرجى الانتظار…', 'auth.verifying': 'جارٍ التحقق…', 'auth.verifyAndSignIn': 'تحقق وسجّل الدخول',
  'auth.invalidResetLink': 'رابط إعادة التعيين غير صالح', 'auth.invalidResetBody': 'ينقص هذا الرابط رمز إعادة التعيين. اطلب رسالة إعادة تعيين جديدة.',
  'auth.passwordUpdated': 'تم تحديث كلمة المرور', 'auth.passwordUpdatedBody': 'تم تسجيل الخروج من جميع الجلسات السابقة. يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.',
  'auth.chooseNewPassword': 'اختر كلمة مرور جديدة', 'auth.resetLinkHelp': 'يمكن استخدام هذا الرابط مرة واحدة وينتهي بعد 60 دقيقة من طلبه.', 'auth.updating': 'جارٍ التحديث…',
  'auth.verifyEmailToContinue': 'تحقق من بريدك للمتابعة', 'auth.verifyEmailSent': 'أرسلنا رابط تحقق إلى بريدك لمساحة {workspace}. افتحه ثم عد إلى هنا.', 'auth.continue': 'متابعة', 'auth.emailVerification': 'التحقق من البريد',
  'auth.workspaceDisabledBadge': 'مساحة العمل معطلة', 'auth.workspaceDisabledTitle': 'مساحة {workspace} معطلة', 'auth.reEnable': 'إعادة تفعيل مساحة العمل', 'auth.reEnabling': 'جارٍ إعادة التفعيل…',
  'auth.selfHostedNote': 'استضافة ذاتية على خادمك الخاص. لا حاجة إلى حساب مزود.', 'auth.setupTitle': 'أعدّ مساحة عملك', 'auth.setupBody': 'أنشئ أول حساب مشرف على هذا الخادم.', 'auth.workspaceName': 'اسم مساحة العمل', 'auth.yourName': 'اسمك', 'auth.creatingWorkspace': 'جارٍ إنشاء مساحة العمل…', 'auth.createWorkspace': 'إنشاء مساحة العمل',
});


Object.assign(en, {
  'settings.workspaceLanguage': 'Workspace default language',
  'settings.workspaceLanguageHelp': 'Used for new members and the sign-in screen. Members can still choose their own language in Profile.',
  'settings.saveLanguage': 'Save language',
  'settings.workspaceLanguageSaved': 'Workspace language saved.',
});
Object.assign(es, {
  'settings.workspaceLanguage': 'Idioma predeterminado del espacio de trabajo',
  'settings.workspaceLanguageHelp': 'Se usa para nuevos miembros y la pantalla de inicio de sesión. Los miembros aún pueden elegir su propio idioma en Perfil.',
  'settings.saveLanguage': 'Guardar idioma',
  'settings.workspaceLanguageSaved': 'Idioma del espacio de trabajo guardado.',
});
Object.assign(fr, {
  'settings.workspaceLanguage': 'Langue par défaut de l’espace de travail',
  'settings.workspaceLanguageHelp': 'Utilisée pour les nouveaux membres et l’écran de connexion. Les membres peuvent toujours choisir leur propre langue dans Profil.',
  'settings.saveLanguage': 'Enregistrer la langue',
  'settings.workspaceLanguageSaved': 'Langue de l’espace de travail enregistrée.',
});
Object.assign(ar, {
  'settings.workspaceLanguage': 'اللغة الافتراضية لمساحة العمل',
  'settings.workspaceLanguageHelp': 'تُستخدم للأعضاء الجدد وشاشة تسجيل الدخول. يمكن للأعضاء اختيار لغتهم الخاصة في الملف الشخصي.',
  'settings.saveLanguage': 'حفظ اللغة',
  'settings.workspaceLanguageSaved': 'تم حفظ لغة مساحة العمل.',
});


Object.assign(en, {
  'draft.ai': 'Accord AI', 'draft.drafting': 'Drafting…', 'draft.failed': 'AI draft failed', 'draft.badge': 'Accord AI draft', 'draft.reviewersOnly': 'Reviewers only · never sent automatically', 'draft.reused': 'Reused approved answer', 'draft.yourAnswer': 'Your answer (leave empty to dismiss without posting)', 'draft.writeAnswer': 'Write the answer in your own words…',
  'composer.mentionTitle': 'Mention someone', 'composer.noMatches': 'No matches', 'composer.mentionHint': 'Tagging an admin in a question channel triggers AI drafting.', 'composer.uploading': 'Uploading files…',
  'thread.adminNote': 'Draft and sources are visible to workspace reviewers only.',
  'message.edited': 'edited',
  'triage.noOpen': 'No open questions', 'triage.noOpenBody': 'Questions posted in AI question channels appear here until they are answered or resolved.', 'triage.reused': 'Reused approved answer',
  'schedule.announcement': 'Announcement', 'schedule.sendAt': 'Send at', 'schedule.pending': 'Pending', 'schedule.noPending': 'No pending announcements.',
  'events.new': 'New event', 'events.closeForm': 'Close form', 'events.titleField': 'Title', 'events.starts': 'Starts', 'events.ends': 'Ends (optional)', 'events.location': 'Location', 'events.link': 'Link', 'events.description': 'Description', 'events.creating': 'Creating…', 'events.create': 'Create event', 'events.loading': 'Loading events…', 'events.upcoming': 'Upcoming', 'events.past': 'Past', 'events.locationPlaceholder': 'Room, building, or Online',
  'workspace.noChannels': 'No channels yet', 'workspace.noChannelsBody': 'Create a channel to get started.',
  'kb.sources': 'Sources', 'kb.stale': 'stale', 'kb.noSources': 'No sources yet. Add lecture notes, PDFs, transcripts, or trusted web pages.', 'kb.retrieval': 'Retrieval preview', 'kb.noMatches': 'No matches. Try different terms or add a source.', 'kb.addSource': 'Add a source', 'kb.pageUrl': 'Page URL', 'kb.keepSync': 'Keep this source in sync', 'kb.keepSyncHelp': 'Re-fetch the page on a schedule and replace its chunks. No raw pages are stored.', 'kb.syncInterval': 'Sync interval (hours)', 'kb.titleField': 'Title', 'kb.tagsField': 'Tags (used to scope channels)', 'kb.textField': 'Text', 'kb.testQuestion': 'Test a student question…', 'kb.urlPlaceholder': 'https://docs.example.com/lecture-notes', 'kb.textPlaceholder': 'Paste lecture notes, a policy, an FAQ… the server chunks and indexes it.', 'kb.deleteSource': 'Delete source', 'kb.toggleSync': 'Toggle scheduled URL sync', 'kb.reembed': 'Re-embed with the current embedding model', 'kb.characters': '{count} characters. Text is chunked and embedded server-side.', 'kb.used': 'used',
});
Object.assign(es, {
  'draft.ai': 'Accord IA', 'draft.drafting': 'Redactando…', 'draft.failed': 'Falló el borrador de IA', 'draft.badge': 'Borrador de Accord IA', 'draft.reviewersOnly': 'Solo revisores · nunca se envía automáticamente', 'draft.reused': 'Respuesta aprobada reutilizada', 'draft.yourAnswer': 'Tu respuesta (déjala vacía para descartar sin publicar)', 'draft.writeAnswer': 'Escribe la respuesta con tus propias palabras…',
  'composer.mentionTitle': 'Mencionar a alguien', 'composer.noMatches': 'Sin coincidencias', 'composer.mentionHint': 'Etiquetar a un administrador en un canal de preguntas activa el borrador de IA.', 'composer.uploading': 'Subiendo archivos…', 'composer.attachmentsStored': 'Los archivos se guardan en el servidor para todos los que pueden leer este canal.', 'composer.attach': 'Adjuntar un archivo',
  'thread.adminNote': 'El borrador y las fuentes solo son visibles para los revisores del espacio de trabajo.',
  'message.edited': 'editado',
  'triage.noOpen': 'No hay preguntas abiertas', 'triage.noOpenBody': 'Las preguntas publicadas en canales de preguntas con IA aparecen aquí hasta que se responden o resuelven.', 'triage.reused': 'Respuesta aprobada reutilizada',
  'schedule.announcement': 'Anuncio', 'schedule.sendAt': 'Enviar el', 'schedule.pending': 'Pendientes', 'schedule.noPending': 'No hay anuncios pendientes.',
  'events.new': 'Nuevo evento', 'events.closeForm': 'Cerrar formulario', 'events.titleField': 'Título', 'events.starts': 'Empieza', 'events.ends': 'Termina (opcional)', 'events.location': 'Ubicación', 'events.link': 'Enlace', 'events.description': 'Descripción', 'events.creating': 'Creando…', 'events.create': 'Crear evento', 'events.loading': 'Cargando eventos…', 'events.upcoming': 'Próximos', 'events.past': 'Pasados', 'events.locationPlaceholder': 'Sala, edificio o en línea',
  'workspace.noChannels': 'Aún no hay canales', 'workspace.noChannelsBody': 'Crea un canal para empezar.',
  'kb.sources': 'Fuentes', 'kb.stale': 'obsoleta', 'kb.noSources': 'Aún no hay fuentes. Añade apuntes, PDF, transcripciones o páginas web de confianza.', 'kb.retrieval': 'Vista previa de recuperación', 'kb.noMatches': 'Sin coincidencias. Prueba otros términos o añade una fuente.', 'kb.addSource': 'Añadir fuente', 'kb.pageUrl': 'URL de la página', 'kb.keepSync': 'Mantener esta fuente sincronizada', 'kb.keepSyncHelp': 'Vuelve a obtener la página según un horario y reemplaza sus fragmentos. No se guardan páginas originales.', 'kb.syncInterval': 'Intervalo de sincronización (horas)', 'kb.titleField': 'Título', 'kb.tagsField': 'Etiquetas (para delimitar canales)', 'kb.textField': 'Texto', 'kb.testQuestion': 'Prueba una pregunta de estudiante…', 'kb.urlPlaceholder': 'https://docs.example.com/apuntes', 'kb.textPlaceholder': 'Pega apuntes, una política, una FAQ… el servidor lo fragmenta e indexa.', 'kb.deleteSource': 'Eliminar fuente', 'kb.toggleSync': 'Alternar sincronización programada de URL', 'kb.reembed': 'Volver a generar embeddings con el modelo actual', 'kb.characters': '{count} caracteres. El texto se fragmenta y se indexa en el servidor.', 'kb.used': 'usado',
});
Object.assign(fr, {
  'draft.ai': 'Accord IA', 'draft.drafting': 'Rédaction…', 'draft.failed': 'Échec du brouillon IA', 'draft.badge': 'Brouillon Accord IA', 'draft.reviewersOnly': 'Relecteurs uniquement · jamais envoyé automatiquement', 'draft.reused': 'Réponse approuvée réutilisée', 'draft.yourAnswer': 'Votre réponse (laissez vide pour ignorer sans publier)', 'draft.writeAnswer': 'Rédigez la réponse avec vos propres mots…',
  'composer.mentionTitle': 'Mentionner quelqu’un', 'composer.noMatches': 'Aucun résultat', 'composer.mentionHint': 'Mentionner un administrateur dans un canal de questions déclenche la rédaction IA.', 'composer.uploading': 'Envoi des fichiers…', 'composer.attachmentsStored': 'Les fichiers sont stockés sur le serveur pour toutes les personnes ayant accès à ce canal.', 'composer.attach': 'Joindre un fichier',
  'thread.adminNote': 'Le brouillon et les sources ne sont visibles que par les relecteurs de l’espace de travail.',
  'message.edited': 'modifié',
  'triage.noOpen': 'Aucune question ouverte', 'triage.noOpenBody': 'Les questions publiées dans les canaux de questions IA apparaissent ici jusqu’à ce qu’elles soient répondues ou résolues.', 'triage.reused': 'Réponse approuvée réutilisée',
  'schedule.announcement': 'Annonce', 'schedule.sendAt': 'Envoyer le', 'schedule.pending': 'En attente', 'schedule.noPending': 'Aucune annonce en attente.',
  'events.new': 'Nouvel événement', 'events.closeForm': 'Fermer le formulaire', 'events.titleField': 'Titre', 'events.starts': 'Début', 'events.ends': 'Fin (facultatif)', 'events.location': 'Lieu', 'events.link': 'Lien', 'events.description': 'Description', 'events.creating': 'Création…', 'events.create': 'Créer l’événement', 'events.loading': 'Chargement des événements…', 'events.upcoming': 'À venir', 'events.past': 'Passés', 'events.locationPlaceholder': 'Salle, bâtiment ou en ligne',
  'workspace.noChannels': 'Aucun canal pour le moment', 'workspace.noChannelsBody': 'Créez un canal pour commencer.',
  'kb.sources': 'Sources', 'kb.stale': 'obsolète', 'kb.noSources': 'Aucune source pour le moment. Ajoutez des notes, PDF, transcriptions ou pages web fiables.', 'kb.retrieval': 'Aperçu de la recherche', 'kb.noMatches': 'Aucun résultat. Essayez d’autres termes ou ajoutez une source.', 'kb.addSource': 'Ajouter une source', 'kb.pageUrl': 'URL de la page', 'kb.keepSync': 'Garder cette source synchronisée', 'kb.keepSyncHelp': 'Récupérez la page selon un calendrier et remplacez ses fragments. Aucune page brute n’est stockée.', 'kb.syncInterval': 'Intervalle de synchronisation (heures)', 'kb.titleField': 'Titre', 'kb.tagsField': 'Balises (pour délimiter les canaux)', 'kb.textField': 'Texte', 'kb.testQuestion': 'Testez une question d’étudiant…', 'kb.urlPlaceholder': 'https://docs.example.com/notes', 'kb.textPlaceholder': 'Collez des notes, une politique, une FAQ… le serveur découpe et indexe.', 'kb.deleteSource': 'Supprimer la source', 'kb.toggleSync': 'Basculer la synchronisation planifiée de l’URL', 'kb.reembed': 'Recalculer les embeddings avec le modèle actuel', 'kb.characters': '{count} caractères. Le texte est découpé et indexé côté serveur.', 'kb.used': 'utilisé',
});
Object.assign(ar, {
  'draft.ai': 'Accord AI', 'draft.drafting': 'جارٍ الصياغة…', 'draft.failed': 'فشلت مسودة الذكاء الاصطناعي', 'draft.badge': 'مسودة Accord AI', 'draft.reviewersOnly': 'للمراجعين فقط · لا تُرسل تلقائيًا أبدًا', 'draft.reused': 'إجابة معتمدة معاد استخدامها', 'draft.yourAnswer': 'إجابتك (اتركها فارغة للتجاهل دون نشر)', 'draft.writeAnswer': 'اكتب الإجابة بكلماتك…',
  'composer.mentionTitle': 'الإشارة إلى شخص', 'composer.noMatches': 'لا نتائج', 'composer.mentionHint': 'الإشارة إلى مشرف في قناة أسئلة تُفعّل صياغة الذكاء الاصطناعي.', 'composer.uploading': 'جارٍ رفع الملفات…', 'composer.attachmentsStored': 'تُحفظ الملفات على الخادم لكل من يمكنه قراءة هذه القناة.', 'composer.attach': 'إرفاق ملف',
  'thread.adminNote': 'المسودة والمصادر مرئية لمراجعي مساحة العمل فقط.',
  'message.edited': 'معدّل',
  'triage.noOpen': 'لا أسئلة مفتوحة', 'triage.noOpenBody': 'تظهر الأسئلة المنشورة في قنوات أسئلة الذكاء الاصطناعي هنا حتى يُرد عليها أو تُحل.', 'triage.reused': 'إجابة معتمدة معاد استخدامها',
  'schedule.announcement': 'إعلان', 'schedule.sendAt': 'الإرسال في', 'schedule.pending': 'قيد الانتظار', 'schedule.noPending': 'لا إعلانات قيد الانتظار.',
  'events.new': 'حدث جديد', 'events.closeForm': 'إغلاق النموذج', 'events.titleField': 'العنوان', 'events.starts': 'يبدأ', 'events.ends': 'ينتهي (اختياري)', 'events.location': 'الموقع', 'events.link': 'الرابط', 'events.description': 'الوصف', 'events.creating': 'جارٍ الإنشاء…', 'events.create': 'إنشاء حدث', 'events.loading': 'جارٍ تحميل الأحداث…', 'events.upcoming': 'القادمة', 'events.past': 'السابقة', 'events.locationPlaceholder': 'قاعة أو مبنى أو عبر الإنترنت',
  'workspace.noChannels': 'لا قنوات بعد', 'workspace.noChannelsBody': 'أنشئ قناة للبدء.',
  'kb.sources': 'المصادر', 'kb.stale': 'قديم', 'kb.noSources': 'لا مصادر بعد. أضف ملاحظات أو ملفات PDF أو نصوصًا أو صفحات ويب موثوقة.', 'kb.retrieval': 'معاينة الاسترجاع', 'kb.noMatches': 'لا نتائج. جرّب مصطلحات أخرى أو أضف مصدرًا.', 'kb.addSource': 'إضافة مصدر', 'kb.pageUrl': 'رابط الصفحة', 'kb.keepSync': 'إبقاء هذا المصدر متزامنًا', 'kb.keepSyncHelp': 'أعد جلب الصفحة وفق جدول واستبدل أجزاءها. لا تُحفظ الصفحات الأصلية.', 'kb.syncInterval': 'فاصل المزامنة (ساعات)', 'kb.titleField': 'العنوان', 'kb.tagsField': 'الوسوم (لتحديد نطاق القنوات)', 'kb.textField': 'النص', 'kb.testQuestion': 'جرّب سؤال طالب…', 'kb.urlPlaceholder': 'https://docs.example.com/notes', 'kb.textPlaceholder': 'الصق ملاحظات أو سياسة أو أسئلة شائعة… يقسّمها الخادم ويفهرسها.', 'kb.deleteSource': 'حذف المصدر', 'kb.toggleSync': 'تبديل المزامنة المجدولة للرابط', 'kb.reembed': 'إعادة التضمين بالنموذج الحالي', 'kb.characters': '{count} حرفًا. يُقسّم النص ويُضمّن على الخادم.', 'kb.used': 'مستخدم',
});


Object.assign(en, {
  'kb.total': '{count} total', 'kb.chunksCount': '{count} chunks', 'kb.embeddedCount': '{count} embedded', 'kb.syncHours': 'sync {hours}h', 'kb.syncOff': 'sync off', 'kb.disableSync': 'Disable sync', 'kb.enableSync': 'Enable sync', 'kb.syncing': 'Syncing…', 'kb.syncNow': 'Sync now', 'kb.reindexing': 'Re-indexing…', 'kb.reindex': 'Re-index', 'kb.source': 'source', 'kb.hybrid': 'hybrid', 'kb.keywordOnly': 'keyword-only', 'kb.textMode': 'Text', 'kb.pdfMode': 'PDF', 'kb.transcriptMode': 'Transcript', 'kb.chooseTranscript': 'Choose a .vtt transcript', 'kb.transcriptHelp': 'In Zoom, open the recording and download “Audio transcript”. Each citation shows the time in the class.', 'kb.recordingUrl': 'Recording link (optional)', 'kb.recordingHelp': 'Everyone who can read a citation can see this link, including any passcode in it. YouTube, Vimeo, and video-file links open at the cited time; Zoom links open at the start, with the time shown beside them.', 'kb.keepNames': 'Keep speaker names', 'kb.keepNamesHelp': 'Off: names are removed from the start of each line, though names spoken aloud remain. On: students and the AI provider can see them. Found: {names}', 'kb.mediaMode': 'Audio / video', 'kb.urlMode': 'Web URL', 'kb.titlePlaceholderUrl': 'Optional — uses page title if empty', 'kb.titlePlaceholder': 'e.g. Lecture 04 — Module 2 deadlines', 'kb.urlHelp': 'The server fetches readable text once and stores only the extracted text. Private/local hosts are blocked.',
});
Object.assign(es, {
  'kb.total': '{count} en total', 'kb.chunksCount': '{count} fragmentos', 'kb.embeddedCount': '{count} indexados', 'kb.syncHours': 'sincronización {hours} h', 'kb.syncOff': 'sincronización desactivada', 'kb.disableSync': 'Desactivar sincronización', 'kb.enableSync': 'Activar sincronización', 'kb.syncing': 'Sincronizando…', 'kb.syncNow': 'Sincronizar ahora', 'kb.reindexing': 'Reindexando…', 'kb.reindex': 'Reindexar', 'kb.source': 'fuente', 'kb.hybrid': 'híbrida', 'kb.keywordOnly': 'solo palabras clave', 'kb.textMode': 'Texto', 'kb.pdfMode': 'PDF', 'kb.transcriptMode': 'Transcripción', 'kb.chooseTranscript': 'Elige una transcripción .vtt', 'kb.transcriptHelp': 'En Zoom, abre la grabación y descarga «Audio transcript». Cada cita muestra el momento de la clase.', 'kb.recordingUrl': 'Enlace de la grabación (opcional)', 'kb.recordingHelp': 'Quien pueda leer una cita verá este enlace, incluido el código de acceso que contenga. Los enlaces de YouTube, Vimeo y archivos de vídeo se abren en el momento citado; los de Zoom se abren al principio, con la hora indicada al lado.', 'kb.keepNames': 'Conservar los nombres de los hablantes', 'kb.keepNamesHelp': 'Desactivado: se quitan los nombres al inicio de cada línea, aunque los dichos en voz alta permanecen. Activado: los estudiantes y el proveedor de IA pueden verlos. Encontrados: {names}', 'kb.mediaMode': 'Audio / vídeo', 'kb.urlMode': 'URL web', 'kb.titlePlaceholderUrl': 'Opcional — usa el título de la página si está vacío', 'kb.titlePlaceholder': 'p. ej. Lección 04 — Plazos del módulo 2', 'kb.urlHelp': 'El servidor obtiene el texto legible una vez y solo guarda el texto extraído. Se bloquean los hosts privados/locales.',
});
Object.assign(fr, {
  'kb.total': '{count} au total', 'kb.chunksCount': '{count} fragments', 'kb.embeddedCount': '{count} indexés', 'kb.syncHours': 'sync {hours} h', 'kb.syncOff': 'sync désactivée', 'kb.disableSync': 'Désactiver la sync', 'kb.enableSync': 'Activer la sync', 'kb.syncing': 'Synchronisation…', 'kb.syncNow': 'Synchroniser', 'kb.reindexing': 'Réindexation…', 'kb.reindex': 'Réindexer', 'kb.source': 'source', 'kb.hybrid': 'hybride', 'kb.keywordOnly': 'mots-clés seuls', 'kb.textMode': 'Texte', 'kb.pdfMode': 'PDF', 'kb.transcriptMode': 'Transcription', 'kb.chooseTranscript': 'Choisir une transcription .vtt', 'kb.transcriptHelp': 'Dans Zoom, ouvrez l’enregistrement et téléchargez « Audio transcript ». Chaque citation indique le moment du cours.', 'kb.recordingUrl': 'Lien de l’enregistrement (facultatif)', 'kb.recordingHelp': 'Toute personne pouvant lire une citation verra ce lien, y compris le code d’accès qu’il contient. Les liens YouTube, Vimeo et fichiers vidéo s’ouvrent au moment cité ; les liens Zoom s’ouvrent au début, avec l’heure indiquée à côté.', 'kb.keepNames': 'Conserver les noms des intervenants', 'kb.keepNamesHelp': 'Désactivé : les noms en début de ligne sont retirés, mais ceux prononcés à voix haute restent. Activé : les étudiants et le fournisseur d’IA peuvent les voir. Trouvés : {names}', 'kb.mediaMode': 'Audio / vidéo', 'kb.urlMode': 'URL web', 'kb.titlePlaceholderUrl': 'Facultatif — utilise le titre de la page si vide', 'kb.titlePlaceholder': 'ex. Cours 04 — Échéances du module 2', 'kb.urlHelp': 'Le serveur récupère une fois le texte lisible et ne stocke que le texte extrait. Les hôtes privés/locaux sont bloqués.',
});
Object.assign(ar, {
  'kb.total': '{count} إجمالًا', 'kb.chunksCount': '{count} أجزاء', 'kb.embeddedCount': '{count} مضمّنة', 'kb.syncHours': 'مزامنة {hours} س', 'kb.syncOff': 'المزامنة متوقفة', 'kb.disableSync': 'إيقاف المزامنة', 'kb.enableSync': 'تفعيل المزامنة', 'kb.syncing': 'جارٍ المزامنة…', 'kb.syncNow': 'زامن الآن', 'kb.reindexing': 'جارٍ إعادة الفهرسة…', 'kb.reindex': 'إعادة الفهرسة', 'kb.source': 'المصدر', 'kb.hybrid': 'هجين', 'kb.keywordOnly': 'كلمات مفتاحية فقط', 'kb.textMode': 'نص', 'kb.pdfMode': 'PDF', 'kb.transcriptMode': 'نص الحصة', 'kb.chooseTranscript': 'اختر ملف ‎.vtt', 'kb.transcriptHelp': 'في Zoom افتح التسجيل ونزّل «Audio transcript». يعرض كل استشهاد وقته في الحصة.', 'kb.recordingUrl': 'رابط التسجيل (اختياري)', 'kb.recordingHelp': 'يرى هذا الرابط كل من يمكنه قراءة الاستشهاد، بما في ذلك أي رمز مرور فيه. تُفتح روابط YouTube وVimeo وملفات الفيديو عند الوقت المذكور، وتُفتح روابط Zoom من البداية مع عرض الوقت بجانبها.', 'kb.keepNames': 'الاحتفاظ بأسماء المتحدثين', 'kb.keepNamesHelp': 'عند الإيقاف تُزال الأسماء من بداية كل سطر، وتبقى الأسماء المنطوقة. عند التفعيل يراها الطلاب ومزوّد الذكاء الاصطناعي. الأسماء: {names}', 'kb.mediaMode': 'صوت / فيديو', 'kb.urlMode': 'رابط ويب', 'kb.titlePlaceholderUrl': 'اختياري — يستخدم عنوان الصفحة إذا تُرك فارغًا', 'kb.titlePlaceholder': 'مثال: المحاضرة 04 — مواعيد الوحدة 2', 'kb.urlHelp': 'يجلب الخادم النص القابل للقراءة مرة واحدة ويحفظ النص المستخرج فقط. تُحظر المضيفات الخاصة/المحلية.',
});


Object.assign(en, {
  'create.name': 'Name', 'create.topicOptional': 'Topic (optional)', 'create.topicPlaceholder': 'What is this channel for?', 'create.aiQuestion': 'AI question channel', 'create.aiQuestionHelp': 'Questions that tag an admin trigger a draft for admin approval.', 'create.announcement': 'Announcement channel', 'create.announcementHelp': 'Only admins can post; members can acknowledge announcements.', 'create.private': 'Private channel', 'create.privateHelp': 'Only admins and members of the selected groups can see it.', 'create.groupsAccess': 'Groups with access', 'create.noGroups': 'No groups yet. Create groups in Settings → Groups.', 'create.tagsForChannel': 'Knowledge-base tags for this channel', 'create.scopeHelp': 'Leave empty to search all documents. Scoping prevents answers leaking between cohorts.', 'create.topic': 'Topic', 'create.tags': 'Knowledge-base tags', 'create.topicAiHelp': 'Tagging an admin here triggers a reviewed AI draft.', 'create.starting': 'Starting…', 'create.startGroupDm': 'Start group DM', 'create.startConversation': 'Start conversation', 'create.admin': 'admin',
});
Object.assign(es, {
  'create.name': 'Nombre', 'create.topicOptional': 'Tema (opcional)', 'create.topicPlaceholder': '¿Para qué es este canal?', 'create.aiQuestion': 'Canal de preguntas con IA', 'create.aiQuestionHelp': 'Las preguntas que etiquetan a un administrador generan un borrador para su aprobación.', 'create.announcement': 'Canal de anuncios', 'create.announcementHelp': 'Solo los administradores pueden publicar; los miembros pueden confirmar los anuncios.', 'create.private': 'Canal privado', 'create.privateHelp': 'Solo los administradores y los miembros de los grupos seleccionados pueden verlo.', 'create.groupsAccess': 'Grupos con acceso', 'create.noGroups': 'Aún no hay grupos. Créalos en Ajustes → Grupos.', 'create.tagsForChannel': 'Etiquetas de la base de conocimiento para este canal', 'create.scopeHelp': 'Déjalo vacío para buscar en todos los documentos. El alcance evita filtrar respuestas entre cohortes.', 'create.topic': 'Tema', 'create.tags': 'Etiquetas de conocimiento', 'create.topicAiHelp': 'Etiquetar a un administrador aquí genera un borrador de IA revisado.', 'create.starting': 'Iniciando…', 'create.startGroupDm': 'Iniciar mensaje grupal', 'create.startConversation': 'Iniciar conversación', 'create.admin': 'admin',
});
Object.assign(fr, {
  'create.name': 'Nom', 'create.topicOptional': 'Sujet (facultatif)', 'create.topicPlaceholder': 'À quoi sert ce canal ?', 'create.aiQuestion': 'Canal de questions IA', 'create.aiQuestionHelp': 'Les questions qui mentionnent un administrateur déclenchent un brouillon à approuver.', 'create.announcement': 'Canal d’annonces', 'create.announcementHelp': 'Seuls les administrateurs publient ; les membres peuvent accuser réception.', 'create.private': 'Canal privé', 'create.privateHelp': 'Seuls les administrateurs et les membres des groupes sélectionnés le voient.', 'create.groupsAccess': 'Groupes autorisés', 'create.noGroups': 'Aucun groupe. Créez-en dans Paramètres → Groupes.', 'create.tagsForChannel': 'Balises de base de connaissances pour ce canal', 'create.scopeHelp': 'Laissez vide pour chercher dans tous les documents. La portée évite les fuites entre cohortes.', 'create.topic': 'Sujet', 'create.tags': 'Balises de connaissances', 'create.topicAiHelp': 'Mentionner un administrateur ici déclenche un brouillon IA relu.', 'create.starting': 'Démarrage…', 'create.startGroupDm': 'Démarrer un message de groupe', 'create.startConversation': 'Démarrer la conversation', 'create.admin': 'admin',
});
Object.assign(ar, {
  'create.name': 'الاسم', 'create.topicOptional': 'الموضوع (اختياري)', 'create.topicPlaceholder': 'ما الغرض من هذه القناة؟', 'create.aiQuestion': 'قناة أسئلة الذكاء الاصطناعي', 'create.aiQuestionHelp': 'الأسئلة التي تشير إلى مشرف تُنشئ مسودة لاعتماد المشرف.', 'create.announcement': 'قناة إعلانات', 'create.announcementHelp': 'ينشر المشرفون فقط؛ ويمكن للأعضاء تأكيد الاطلاع.', 'create.private': 'قناة خاصة', 'create.privateHelp': 'يراها المشرفون وأعضاء المجموعات المحددة فقط.', 'create.groupsAccess': 'المجموعات المسموح لها', 'create.noGroups': 'لا مجموعات بعد. أنشئها في الإعدادات ← المجموعات.', 'create.tagsForChannel': 'وسوم قاعدة المعرفة لهذه القناة', 'create.scopeHelp': 'اتركه فارغًا للبحث في جميع المستندات. يمنع تحديد النطاق تسريب الإجابات بين الدفعات.', 'create.topic': 'الموضوع', 'create.tags': 'وسوم المعرفة', 'create.topicAiHelp': 'الإشارة إلى مشرف هنا تُفعّل مسودة ذكاء اصطناعي مراجعة.', 'create.starting': 'جارٍ البدء…', 'create.startGroupDm': 'بدء رسالة جماعية', 'create.startConversation': 'بدء محادثة', 'create.admin': 'مشرف',
});


Object.assign(en, {
  'markdown.bold': 'Bold (**text**)', 'markdown.italic': 'Italic (*text*)', 'markdown.strike': 'Strikethrough (~~text~~)', 'markdown.link': 'Link [text](url)', 'markdown.bullet': 'Bulleted list', 'markdown.inlineCode': 'Inline code (`code`)', 'markdown.codeBlock': 'Code block (```)', 'markdown.label': 'Markdown',
  'create.noTags': 'No knowledge-base tags yet. Add documents first, or type a new tag.', 'create.tagPlaceholder': 'Add a tag, e.g. cohort-1',
});
Object.assign(es, {
  'markdown.bold': 'Negrita (**texto**)', 'markdown.italic': 'Cursiva (*texto*)', 'markdown.strike': 'Tachado (~~texto~~)', 'markdown.link': 'Enlace [texto](url)', 'markdown.bullet': 'Lista con viñetas', 'markdown.inlineCode': 'Código en línea (`código`)', 'markdown.codeBlock': 'Bloque de código (```)', 'markdown.label': 'Markdown',
  'create.noTags': 'Aún no hay etiquetas de conocimiento. Añade documentos o escribe una etiqueta nueva.', 'create.tagPlaceholder': 'Añadir etiqueta, p. ej. cohorte-1',
});
Object.assign(fr, {
  'markdown.bold': 'Gras (**texte**)', 'markdown.italic': 'Italique (*texte*)', 'markdown.strike': 'Barré (~~texte~~)', 'markdown.link': 'Lien [texte](url)', 'markdown.bullet': 'Liste à puces', 'markdown.inlineCode': 'Code en ligne (`code`)', 'markdown.codeBlock': 'Bloc de code (```)', 'markdown.label': 'Markdown',
  'create.noTags': 'Aucune balise de connaissances. Ajoutez des documents ou saisissez une nouvelle balise.', 'create.tagPlaceholder': 'Ajouter une balise, ex. cohorte-1',
});
Object.assign(ar, {
  'markdown.bold': 'عريض (**نص**)', 'markdown.italic': 'مائل (*نص*)', 'markdown.strike': 'يتوسطه خط (~~نص~~)', 'markdown.link': 'رابط [نص](url)', 'markdown.bullet': 'قائمة نقطية', 'markdown.inlineCode': 'رمز مضمّن (`رمز`)', 'markdown.codeBlock': 'كتلة رمز (```)', 'markdown.label': 'Markdown',
  'create.noTags': 'لا وسوم معرفة بعد. أضف مستندات أولًا أو اكتب وسمًا جديدًا.', 'create.tagPlaceholder': 'أضف وسمًا، مثل cohort-1',
});


Object.assign(en, {
  'auth.adminReenable': 'You are signed in as an admin. Re-enable the workspace to restore access.', 'auth.contactAdmin': 'Contact a workspace administrator to re-enable it.', 'auth.oneMoment': 'One moment…', 'auth.emailVerified': 'Email verified', 'auth.emailConfirmed': 'Your email address is confirmed. You can continue to Accord.', 'auth.verificationFailed': 'Verification failed',
  'notifications.markAll': 'Mark all read', 'notifications.caughtUp': 'You’re all caught up.', 'nav.aiQuestionChannel': 'AI-assisted question channel', 'search.minChars': 'Type at least two characters and press Enter.', 'pins.loading': 'Loading pins…', 'answers.open': 'open',
});
Object.assign(es, {
  'auth.adminReenable': 'Has iniciado sesión como administrador. Reactiva el espacio de trabajo para restaurar el acceso.', 'auth.contactAdmin': 'Contacta con un administrador del espacio de trabajo para reactivarlo.', 'auth.oneMoment': 'Un momento…', 'auth.emailVerified': 'Correo verificado', 'auth.emailConfirmed': 'Tu correo está confirmado. Puedes continuar a Accord.', 'auth.verificationFailed': 'Falló la verificación',
  'notifications.markAll': 'Marcar todo como leído', 'notifications.caughtUp': 'Estás al día.', 'nav.aiQuestionChannel': 'Canal de preguntas asistido por IA', 'search.minChars': 'Escribe al menos dos caracteres y pulsa Intro.', 'pins.loading': 'Cargando fijados…', 'answers.open': 'abrir',
});
Object.assign(fr, {
  'auth.adminReenable': 'Vous êtes connecté en tant qu’administrateur. Réactivez l’espace de travail pour restaurer l’accès.', 'auth.contactAdmin': 'Contactez un administrateur de l’espace de travail pour le réactiver.', 'auth.oneMoment': 'Un instant…', 'auth.emailVerified': 'E-mail vérifié', 'auth.emailConfirmed': 'Votre adresse e-mail est confirmée. Vous pouvez continuer vers Accord.', 'auth.verificationFailed': 'Échec de la vérification',
  'notifications.markAll': 'Tout marquer comme lu', 'notifications.caughtUp': 'Vous êtes à jour.', 'nav.aiQuestionChannel': 'Canal de questions assisté par IA', 'search.minChars': 'Saisissez au moins deux caractères et appuyez sur Entrée.', 'pins.loading': 'Chargement des épinglés…', 'answers.open': 'ouvrir',
});
Object.assign(ar, {
  'auth.adminReenable': 'أنت مسجّل الدخول كمشرف. أعد تفعيل مساحة العمل لاستعادة الوصول.', 'auth.contactAdmin': 'تواصل مع مشرف مساحة العمل لإعادة تفعيلها.', 'auth.oneMoment': 'لحظة…', 'auth.emailVerified': 'تم التحقق من البريد', 'auth.emailConfirmed': 'تم تأكيد بريدك الإلكتروني. يمكنك متابعة Accord.', 'auth.verificationFailed': 'فشل التحقق',
  'notifications.markAll': 'تحديد الكل كمقروء', 'notifications.caughtUp': 'أنت على اطلاع بكل شيء.', 'nav.aiQuestionChannel': 'قناة أسئلة بمساعدة الذكاء الاصطناعي', 'search.minChars': 'اكتب حرفين على الأقل ثم اضغط Enter.', 'pins.loading': 'جارٍ تحميل المثبتة…', 'answers.open': 'فتح',
});


Object.assign(en, {
  'settings.avatarHelp': 'Choose a color or upload a square photo. Images are resized in your browser before upload.', 'settings.uploadPhoto': 'Upload photo', 'settings.removePhoto': 'Remove photo', 'settings.chooseAvatarColor': 'Choose avatar color', 'settings.avatarTypeError': 'Choose a PNG, JPEG, or WebP image.', 'settings.avatarSizeError': 'Choose an image smaller than 8 MB.', 'settings.theme': 'Theme', 'settings.themeHelp': 'Theme is saved on this device. System follows your operating system setting.', 'theme.light': 'Light', 'theme.dark': 'Dark', 'theme.system': 'System',
});
Object.assign(es, {
  'settings.avatarHelp': 'Elige un color o sube una foto cuadrada. Las imágenes se redimensionan en tu navegador antes de subirlas.', 'settings.uploadPhoto': 'Subir foto', 'settings.removePhoto': 'Quitar foto', 'settings.chooseAvatarColor': 'Elegir color de avatar', 'settings.avatarTypeError': 'Elige una imagen PNG, JPEG o WebP.', 'settings.avatarSizeError': 'Elige una imagen de menos de 8 MB.', 'settings.theme': 'Tema', 'settings.themeHelp': 'El tema se guarda en este dispositivo. Sistema sigue la configuración de tu sistema operativo.', 'theme.light': 'Claro', 'theme.dark': 'Oscuro', 'theme.system': 'Sistema',
});
Object.assign(fr, {
  'settings.avatarHelp': 'Choisissez une couleur ou téléversez une photo carrée. Les images sont redimensionnées dans votre navigateur avant l’envoi.', 'settings.uploadPhoto': 'Téléverser une photo', 'settings.removePhoto': 'Supprimer la photo', 'settings.chooseAvatarColor': 'Choisir la couleur d’avatar', 'settings.avatarTypeError': 'Choisissez une image PNG, JPEG ou WebP.', 'settings.avatarSizeError': 'Choisissez une image de moins de 8 Mo.', 'settings.theme': 'Thème', 'settings.themeHelp': 'Le thème est enregistré sur cet appareil. Système suit le réglage de votre système d’exploitation.', 'theme.light': 'Clair', 'theme.dark': 'Sombre', 'theme.system': 'Système',
});
Object.assign(ar, {
  'settings.avatarHelp': 'اختر لونًا أو ارفع صورة مربعة. تُعاد أبعاد الصور في متصفحك قبل الرفع.', 'settings.uploadPhoto': 'رفع صورة', 'settings.removePhoto': 'إزالة الصورة', 'settings.chooseAvatarColor': 'اختيار لون الصورة الرمزية', 'settings.avatarTypeError': 'اختر صورة PNG أو JPEG أو WebP.', 'settings.avatarSizeError': 'اختر صورة أصغر من 8 ميغابايت.', 'settings.theme': 'المظهر', 'settings.themeHelp': 'يُحفظ المظهر على هذا الجهاز. يتبع «النظام» إعداد نظام التشغيل.', 'theme.light': 'فاتح', 'theme.dark': 'داكن', 'theme.system': 'النظام',
});


Object.assign(en, {
  'nav.collapseSidebar': 'Collapse channel sidebar', 'nav.expandSidebar': 'Show channel sidebar', 'nav.workspaceSettings': 'Workspace & account settings',
});
Object.assign(es, {
  'nav.collapseSidebar': 'Contraer barra de canales', 'nav.expandSidebar': 'Mostrar barra de canales', 'nav.workspaceSettings': 'Ajustes del espacio de trabajo y la cuenta',
});
Object.assign(fr, {
  'nav.collapseSidebar': 'Réduire la barre des canaux', 'nav.expandSidebar': 'Afficher la barre des canaux', 'nav.workspaceSettings': 'Paramètres de l’espace de travail et du compte',
});
Object.assign(ar, {
  'nav.collapseSidebar': 'طي شريط القنوات', 'nav.expandSidebar': 'إظهار شريط القنوات', 'nav.workspaceSettings': 'إعدادات مساحة العمل والحساب',
});


Object.assign(en, { 'settings.workspaceNote': 'Workspace-wide changes apply to every member. Your personal name, photo, language, and theme are under Profile.' });
Object.assign(es, { 'settings.workspaceNote': 'Los cambios del espacio de trabajo se aplican a todos los miembros. Tu nombre, foto, idioma y tema personales están en Perfil.' });
Object.assign(fr, { 'settings.workspaceNote': 'Les modifications de l’espace de travail s’appliquent à tous les membres. Votre nom, photo, langue et thème personnels se trouvent dans Profil.' });
Object.assign(ar, { 'settings.workspaceNote': 'تسري تغييرات مساحة العمل على جميع الأعضاء. اسمك وصورتك ولغتك ومظهرك الشخصي في الملف الشخصي.' });


Object.assign(en, {
  'settings.workspaceSettings': 'Workspace settings',
  'settings.workspaceSettingsSubtitle': 'Providers, guardrails, members, email, and storage.',
  'settings.profileSubtitle': 'Your profile.',
});


Object.assign(en, { 'nav.starred': 'Starred', 'nav.browseChannels': 'Browse channels' });
Object.assign(es, { 'nav.starred': 'Destacados', 'nav.browseChannels': 'Explorar canales' });
Object.assign(fr, { 'nav.starred': 'Favoris', 'nav.browseChannels': 'Parcourir les canaux' });
Object.assign(ar, { 'nav.starred': 'المميزة', 'nav.browseChannels': 'تصفح القنوات' });


Object.assign(en, {
  'channel.options': 'Channel options', 'channel.optionsTitle': '#{channel} options', 'channel.star': 'Star channel', 'channel.unstar': 'Unstar channel', 'channel.starHelp': 'Keep this channel at the top of your sidebar.', 'channel.starred': 'Channel starred.', 'channel.unstarred': 'Channel unstarred.', 'channel.move': 'Move channel', 'channel.moveHelp': 'Reorder this channel in your sidebar.', 'channel.moveUp': 'Move up', 'channel.moveDown': 'Move down', 'channel.invitePeople': 'Invite people', 'channel.inviteHelp': 'Add workspace members to this channel.', 'channel.invite': 'Invite selected', 'channel.invited': 'Members invited.', 'channel.noInviteCandidates': 'Everyone in the workspace is already here.', 'channel.privateInviteAdminOnly': 'Only admins can add members to a private channel.', 'channel.makePrivate': 'Make private', 'channel.makePublic': 'Make public', 'channel.makePrivateHelp': 'Only admins and invited members can see it. Only admins can add people.', 'channel.makePublicHelp': 'Everyone in the workspace can find and join it again.', 'channel.privateWarning': 'Make this channel private? Non-admin members will lose access until invited by an admin.', 'channel.nowPrivate': 'Channel is now private.', 'channel.nowPublic': 'Channel is now public.', 'channel.dangerZone': 'Channel membership', 'channel.leave': 'Leave channel', 'channel.leaveHelp': 'Hide this channel from your sidebar. An admin can invite you back.', 'channel.leaveConfirm': 'Leave this channel?', 'channel.delete': 'Delete channel', 'channel.deleteHelp': 'Permanently remove this channel from the workspace. Messages are retained in the database but hidden.', 'channel.deleteConfirm': 'Type the channel name “{channel}” to confirm deletion:', 'channel.deleteNameMismatch': 'Channel name did not match.', 'channel.pinnedCount': '{count} pinned', 'channel.viewAllPins': 'View all', 'message.anonymous': 'Anonymous',
});
Object.assign(es, {
  'channel.options': 'Opciones del canal', 'channel.optionsTitle': 'Opciones de #{channel}', 'channel.star': 'Destacar canal', 'channel.unstar': 'Quitar destacado', 'channel.starHelp': 'Mantén este canal al principio de la barra lateral.', 'channel.starred': 'Canal destacado.', 'channel.unstarred': 'Canal sin destacar.', 'channel.move': 'Mover canal', 'channel.moveHelp': 'Reordena este canal en la barra lateral.', 'channel.moveUp': 'Mover arriba', 'channel.moveDown': 'Mover abajo', 'channel.invitePeople': 'Invitar personas', 'channel.inviteHelp': 'Añade miembros del espacio de trabajo a este canal.', 'channel.invite': 'Invitar seleccionados', 'channel.invited': 'Miembros invitados.', 'channel.noInviteCandidates': 'Todos los miembros ya están aquí.', 'channel.privateInviteAdminOnly': 'Solo los administradores pueden añadir miembros a un canal privado.', 'channel.makePrivate': 'Hacer privado', 'channel.makePublic': 'Hacer público', 'channel.makePrivateHelp': 'Solo administradores e invitados pueden verlo. Solo los administradores pueden añadir personas.', 'channel.makePublicHelp': 'Todos en el espacio pueden encontrarlo y unirse de nuevo.', 'channel.privateWarning': '¿Hacer privado este canal? Los miembros no administradores perderán acceso hasta que un administrador los invite.', 'channel.nowPrivate': 'El canal ahora es privado.', 'channel.nowPublic': 'El canal ahora es público.', 'channel.dangerZone': 'Pertenencia al canal', 'channel.leave': 'Salir del canal', 'channel.leaveHelp': 'Oculta este canal de tu barra lateral. Un administrador puede invitarte de nuevo.', 'channel.leaveConfirm': '¿Salir de este canal?', 'channel.delete': 'Eliminar canal', 'channel.deleteHelp': 'Elimina este canal del espacio de trabajo. Los mensajes se conservan en la base de datos pero quedan ocultos.', 'channel.deleteConfirm': 'Escribe el nombre del canal «{channel}» para confirmar:', 'channel.deleteNameMismatch': 'El nombre del canal no coincide.', 'channel.pinnedCount': '{count} fijados', 'channel.viewAllPins': 'Ver todos', 'message.anonymous': 'Anónimo',
});
Object.assign(fr, {
  'channel.options': 'Options du canal', 'channel.optionsTitle': 'Options de #{channel}', 'channel.star': 'Ajouter aux favoris', 'channel.unstar': 'Retirer des favoris', 'channel.starHelp': 'Gardez ce canal en haut de votre barre latérale.', 'channel.starred': 'Canal ajouté aux favoris.', 'channel.unstarred': 'Canal retiré des favoris.', 'channel.move': 'Déplacer le canal', 'channel.moveHelp': 'Réorganisez ce canal dans la barre latérale.', 'channel.moveUp': 'Monter', 'channel.moveDown': 'Descendre', 'channel.invitePeople': 'Inviter des personnes', 'channel.inviteHelp': 'Ajoutez des membres de l’espace de travail à ce canal.', 'channel.invite': 'Inviter la sélection', 'channel.invited': 'Membres invités.', 'channel.noInviteCandidates': 'Tous les membres sont déjà ici.', 'channel.privateInviteAdminOnly': 'Seuls les administrateurs peuvent ajouter des membres à un canal privé.', 'channel.makePrivate': 'Rendre privé', 'channel.makePublic': 'Rendre public', 'channel.makePrivateHelp': 'Seuls les administrateurs et les invités le voient. Seuls les administrateurs peuvent ajouter des personnes.', 'channel.makePublicHelp': 'Tous les membres peuvent le retrouver et le rejoindre.', 'channel.privateWarning': 'Rendre ce canal privé ? Les membres non administrateurs perdront l’accès jusqu’à invitation par un administrateur.', 'channel.nowPrivate': 'Le canal est maintenant privé.', 'channel.nowPublic': 'Le canal est maintenant public.', 'channel.dangerZone': 'Appartenance au canal', 'channel.leave': 'Quitter le canal', 'channel.leaveHelp': 'Masquez ce canal de votre barre latérale. Un administrateur peut vous réinviter.', 'channel.leaveConfirm': 'Quitter ce canal ?', 'channel.delete': 'Supprimer le canal', 'channel.deleteHelp': 'Supprime ce canal de l’espace de travail. Les messages restent en base mais sont masqués.', 'channel.deleteConfirm': 'Saisissez le nom du canal « {channel} » pour confirmer :', 'channel.deleteNameMismatch': 'Le nom du canal ne correspond pas.', 'channel.pinnedCount': '{count} épinglés', 'channel.viewAllPins': 'Tout voir', 'message.anonymous': 'Anonyme',
});
Object.assign(ar, {
  'channel.options': 'خيارات القناة', 'channel.optionsTitle': 'خيارات #{channel}', 'channel.star': 'تمييز القناة', 'channel.unstar': 'إلغاء تمييز القناة', 'channel.starHelp': 'أبقِ هذه القناة في أعلى الشريط الجانبي.', 'channel.starred': 'تم تمييز القناة.', 'channel.unstarred': 'تم إلغاء تمييز القناة.', 'channel.move': 'نقل القناة', 'channel.moveHelp': 'أعد ترتيب هذه القناة في الشريط الجانبي.', 'channel.moveUp': 'تحريك لأعلى', 'channel.moveDown': 'تحريك لأسفل', 'channel.invitePeople': 'دعوة أشخاص', 'channel.inviteHelp': 'أضف أعضاء مساحة العمل إلى هذه القناة.', 'channel.invite': 'دعوة المحددين', 'channel.invited': 'تمت دعوة الأعضاء.', 'channel.noInviteCandidates': 'جميع أعضاء مساحة العمل موجودون بالفعل.', 'channel.privateInviteAdminOnly': 'يمكن للمشرفين فقط إضافة أعضاء إلى قناة خاصة.', 'channel.makePrivate': 'جعلها خاصة', 'channel.makePublic': 'جعلها عامة', 'channel.makePrivateHelp': 'يراها المشرفون والمدعوون فقط. يمكن للمشرفين فقط إضافة أشخاص.', 'channel.makePublicHelp': 'يمكن لجميع أعضاء مساحة العمل العثور عليها والانضمام مجددًا.', 'channel.privateWarning': 'هل تريد جعل هذه القناة خاصة؟ سيفقد الأعضاء غير المشرفين الوصول حتى يدعوهم مشرف.', 'channel.nowPrivate': 'أصبحت القناة خاصة.', 'channel.nowPublic': 'أصبحت القناة عامة.', 'channel.dangerZone': 'عضوية القناة', 'channel.leave': 'مغادرة القناة', 'channel.leaveHelp': 'أخفِ هذه القناة من الشريط الجانبي. يمكن للمشرف دعوتك مجددًا.', 'channel.leaveConfirm': 'هل تريد مغادرة هذه القناة؟', 'channel.delete': 'حذف القناة', 'channel.deleteHelp': 'أزل هذه القناة من مساحة العمل. تبقى الرسائل في قاعدة البيانات لكنها مخفية.', 'channel.deleteConfirm': 'اكتب اسم القناة «{channel}» للتأكيد:', 'channel.deleteNameMismatch': 'اسم القناة غير مطابق.', 'channel.pinnedCount': '{count} مثبتة', 'channel.viewAllPins': 'عرض الكل', 'message.anonymous': 'مجهول',
});
Object.assign(en, {
  'thread.summarize': 'Summarize thread', 'thread.summarizing': 'Summarizing…', 'thread.summary': 'AI thread summary', 'thread.summaryEmpty': 'No summary yet.', 'thread.summaryError': 'Could not summarize this thread.', 'thread.summaryClose': 'Hide summary', 'thread.summaryReplies': 'Based on {count} replies',
});
Object.assign(es, {
  'thread.summarize': 'Resumir hilo', 'thread.summarizing': 'Resumiendo…', 'thread.summary': 'Resumen del hilo con IA', 'thread.summaryEmpty': 'Aún no hay resumen.', 'thread.summaryError': 'No se pudo resumir este hilo.', 'thread.summaryClose': 'Ocultar resumen', 'thread.summaryReplies': 'Basado en {count} respuestas',
});
Object.assign(fr, {
  'thread.summarize': 'Résumer le fil', 'thread.summarizing': 'Résumé en cours…', 'thread.summary': 'Résumé du fil par IA', 'thread.summaryEmpty': 'Aucun résumé.', 'thread.summaryError': 'Impossible de résumer ce fil.', 'thread.summaryClose': 'Masquer le résumé', 'thread.summaryReplies': 'D’après {count} réponses',
});
Object.assign(ar, {
  'thread.summarize': 'تلخيص الخيط', 'thread.summarizing': 'جارٍ التلخيص…', 'thread.summary': 'ملخص الخيط بالذكاء الاصطناعي', 'thread.summaryEmpty': 'لا ملخص بعد.', 'thread.summaryError': 'تعذّر تلخيص هذا الخيط.', 'thread.summaryClose': 'إخفاء الملخص', 'thread.summaryReplies': 'استنادًا إلى {count} ردًا',
});


Object.assign(en, {
  'browse.title': 'Browse channels', 'browse.subtitle': 'Find public channels in this workspace.', 'browse.join': 'Join', 'browse.open': 'Open', 'browse.joined': 'Joined #{channel}.', 'browse.members': '{count} members', 'browse.empty': 'No public channels are available.',
});
Object.assign(es, {
  'browse.title': 'Explorar canales', 'browse.subtitle': 'Encuentra canales públicos de este espacio.', 'browse.join': 'Unirse', 'browse.open': 'Abrir', 'browse.joined': 'Te uniste a #{channel}.', 'browse.members': '{count} miembros', 'browse.empty': 'No hay canales públicos disponibles.',
});
Object.assign(fr, {
  'browse.title': 'Parcourir les canaux', 'browse.subtitle': 'Trouvez les canaux publics de cet espace.', 'browse.join': 'Rejoindre', 'browse.open': 'Ouvrir', 'browse.joined': 'Vous avez rejoint #{channel}.', 'browse.members': '{count} membres', 'browse.empty': 'Aucun canal public disponible.',
});
Object.assign(ar, {
  'browse.title': 'تصفح القنوات', 'browse.subtitle': 'اعثر على القنوات العامة في مساحة العمل هذه.', 'browse.join': 'انضمام', 'browse.open': 'فتح', 'browse.joined': 'انضممت إلى #{channel}.', 'browse.members': '{count} أعضاء', 'browse.empty': 'لا قنوات عامة متاحة.',
});


Object.assign(en, {
  'thread.title': 'Thread', 'thread.close': 'Close thread', 'thread.empty': 'No replies yet. Start the conversation.', 'thread.notFound': 'Thread not found.', 'thread.reply': 'Reply…', 'thread.adminNote': 'Draft and sources are visible to workspace reviewers only.',
});


Object.assign(en, {
  'settings.appearance': 'Appearance', 'settings.appearanceTitle': 'Theme & language', 'settings.appearanceHelp': 'Choose how Accord looks and which language you use. Theme is saved on this device.', 'settings.languageSaved': 'Language saved.', 'settings.workspaceTheme': 'Workspace default theme', 'settings.workspaceThemeHelp': 'Applied to new members and visitors who have not chosen a theme on this device.', 'settings.saveAppearance': 'Save language & theme',
});
Object.assign(es, {
  'settings.appearance': 'Apariencia', 'settings.appearanceTitle': 'Tema e idioma', 'settings.appearanceHelp': 'Elige cómo se ve Accord y el idioma que usas. El tema se guarda en este dispositivo.', 'settings.languageSaved': 'Idioma guardado.', 'settings.workspaceTheme': 'Tema predeterminado del espacio de trabajo', 'settings.workspaceThemeHelp': 'Se aplica a nuevos miembros y visitantes que no hayan elegido un tema en este dispositivo.', 'settings.saveAppearance': 'Guardar idioma y tema',
});
Object.assign(fr, {
  'settings.appearance': 'Apparence', 'settings.appearanceTitle': 'Thème et langue', 'settings.appearanceHelp': 'Choisissez l’apparence d’Accord et votre langue. Le thème est enregistré sur cet appareil.', 'settings.languageSaved': 'Langue enregistrée.', 'settings.workspaceTheme': 'Thème par défaut de l’espace de travail', 'settings.workspaceThemeHelp': 'Appliqué aux nouveaux membres et visiteurs qui n’ont pas choisi de thème sur cet appareil.', 'settings.saveAppearance': 'Enregistrer langue et thème',
});
Object.assign(ar, {
  'settings.appearance': 'المظهر', 'settings.appearanceTitle': 'المظهر واللغة', 'settings.appearanceHelp': 'اختر شكل Accord واللغة التي تستخدمها. يُحفظ المظهر على هذا الجهاز.', 'settings.languageSaved': 'تم حفظ اللغة.', 'settings.workspaceTheme': 'المظهر الافتراضي لمساحة العمل', 'settings.workspaceThemeHelp': 'يُطبق على الأعضاء الجدد والزوار الذين لم يختاروا مظهرًا على هذا الجهاز.', 'settings.saveAppearance': 'حفظ اللغة والمظهر',
});


Object.assign(en, {
  'composer.broadcastWarning': '{token} notifies everyone in this audience. Use it only for important updates.', 'composer.broadcastConfirm': 'Send {token}? This will notify many people.', 'composer.broadcastDenied': 'Only admins can use @channel, @here, @all, or @everyone unless workspace settings allow it.',
  'settings.broadcastMentionPermission': 'Who can use @channel, @here, @all, @everyone', 'settings.broadcastPermissionHelp': 'Broadcast mentions notify many people. Admins are allowed by default; you can extend this to moderators or all members.', 'settings.broadcastAdmins': 'Admins only (default)', 'settings.broadcastModerators': 'Admins and moderators', 'settings.broadcastMembers': 'All members',
});
Object.assign(es, {
  'composer.broadcastWarning': '{token} notifica a todos en esta audiencia. Úsalo solo para avisos importantes.', 'composer.broadcastConfirm': '¿Enviar {token}? Esto notificará a muchas personas.', 'composer.broadcastDenied': 'Solo los administradores pueden usar @channel, @here, @all o @everyone, salvo que los ajustes del espacio lo permitan.',
  'settings.broadcastMentionPermission': 'Quién puede usar @channel, @here, @all, @everyone', 'settings.broadcastPermissionHelp': 'Las menciones generales notifican a muchas personas. Por defecto solo administradores; puedes ampliarlo a moderadores o todos los miembros.', 'settings.broadcastAdmins': 'Solo administradores (predeterminado)', 'settings.broadcastModerators': 'Administradores y moderadores', 'settings.broadcastMembers': 'Todos los miembros',
});
Object.assign(fr, {
  'composer.broadcastWarning': '{token} notifie tout le public concerné. Utilisez-le uniquement pour les annonces importantes.', 'composer.broadcastConfirm': 'Envoyer {token} ? Cela notifiera de nombreuses personnes.', 'composer.broadcastDenied': 'Seuls les administrateurs peuvent utiliser @channel, @here, @all ou @everyone, sauf si les paramètres de l’espace l’autorisent.',
  'settings.broadcastMentionPermission': 'Qui peut utiliser @channel, @here, @all, @everyone', 'settings.broadcastPermissionHelp': 'Les mentions générales notifient beaucoup de personnes. Par défaut, seuls les administrateurs ; vous pouvez l’étendre aux modérateurs ou à tous les membres.', 'settings.broadcastAdmins': 'Administrateurs uniquement (par défaut)', 'settings.broadcastModerators': 'Administrateurs et modérateurs', 'settings.broadcastMembers': 'Tous les membres',
});
Object.assign(ar, {
  'composer.broadcastWarning': '{token} يُشعر كل من في هذا النطاق. استخدمه للإعلانات المهمة فقط.', 'composer.broadcastConfirm': 'إرسال {token}؟ سيؤدي هذا إلى إشعار العديد من الأشخاص.', 'composer.broadcastDenied': 'يمكن للمشرفين فقط استخدام @channel أو @here أو @all أو @everyone ما لم تسمح إعدادات مساحة العمل بذلك.',
  'settings.broadcastMentionPermission': 'من يمكنه استخدام @channel و@here و@all و@everyone', 'settings.broadcastPermissionHelp': 'الإشارات العامة تُشعر العديد من الأشخاص. المشرفون فقط افتراضيًا؛ يمكنك توسيعها للمشرفين المساعدين أو جميع الأعضاء.', 'settings.broadcastAdmins': 'المشرفون فقط (افتراضي)', 'settings.broadcastModerators': 'المشرفون والمساعدون', 'settings.broadcastMembers': 'جميع الأعضاء',
});


Object.assign(en, { 'settings.saveBroadcast': 'Save mention permissions', 'settings.broadcastSaved': 'Mention permissions saved.' });
Object.assign(es, { 'settings.saveBroadcast': 'Guardar permisos de menciones', 'settings.broadcastSaved': 'Permisos de menciones guardados.' });
Object.assign(fr, { 'settings.saveBroadcast': 'Enregistrer les permissions de mention', 'settings.broadcastSaved': 'Permissions de mention enregistrées.' });
Object.assign(ar, { 'settings.saveBroadcast': 'حفظ أذونات الإشارات', 'settings.broadcastSaved': 'تم حفظ أذونات الإشارات.' });

Object.assign(en, {
  'message.openQuestion': 'Open question',
  'message.answered': 'Answered',
  'message.resolved': 'Resolved',
  'message.stage.drafting': 'Preparing an answer',
  'message.stage.review': 'Waiting for staff to check',
  'message.stage.staff': 'Waiting for staff to answer',
  'similar.title': 'This may already be answered',
  'similar.hide': 'Hide suggestions',
  'similar.open': 'Open the conversation',
  'auth.username': 'Username',
  'auth.usernameOptional': 'Username (optional)',
  'auth.usernameHelp': 'Others mention you with it, like @sam. Leave it empty to get one from your name.',
  'settings.usernameHelp': 'Unique in this workspace. Others use it to mention you.',
  'channel.introQuestions': 'Ask a question here. Accord AI can draft an answer from class materials, and staff check every answer before it is posted.',
  'composer.mentionHint': 'The people you mention get a notification.',
  'create.aiQuestionHelp': 'Accord AI drafts answers to questions here for staff to approve.',
  'create.topicAiHelp': 'Accord AI drafts answers here, and staff approve them before posting.',
  'temporary.title': 'Choose your own password',
  'temporary.body': 'You signed in with a temporary password. Replace it with one only you know.',
  'temporary.confirm': 'Repeat new password',
  'temporary.mismatch': 'The passwords do not match.',
  'temporary.save': 'Save and continue',
  'welcome.title': 'Welcome to {workspace}',
  'welcome.ask': 'Ask your questions in #{channel}. You can also ask without showing your name.',
  'welcome.library': 'Look in the answer library first. Your question may already be answered.',
  'welcome.later': 'Look around first',
  'welcome.askNow': 'Ask a question',
  'channel.whoHasAccess': 'Who has access ({count})',
  'channel.access.admin': 'Admin',
  'channel.access.invited': 'Invited',
  'channel.access.group': 'Through a group',
  'channel.removeAccess': 'Remove',
  'channel.removeConfirm': 'Remove {name} from #{channel}? They will no longer see its messages.',
  'channel.removed': '{name} no longer has access.',
  'channel.stillInGroup': '{name} still has access through a group. Remove them from the group as well.',
});
Object.assign(es, {
  'message.openQuestion': 'Pregunta abierta',
  'message.answered': 'Respondida',
  'message.resolved': 'Resuelta',
  'message.stage.drafting': 'Preparando una respuesta',
  'message.stage.review': 'A la espera de revisión del personal',
  'message.stage.staff': 'A la espera de respuesta del personal',
  'similar.title': 'Puede que ya tenga respuesta',
  'similar.hide': 'Ocultar sugerencias',
  'similar.open': 'Abrir la conversación',
  'auth.username': 'Nombre de usuario',
  'auth.usernameOptional': 'Nombre de usuario (opcional)',
  'auth.usernameHelp': 'Otros te mencionan con él, como @sam. Déjalo vacío para crear uno a partir de tu nombre.',
  'settings.usernameHelp': 'Único en este espacio de trabajo. Otros lo usan para mencionarte.',
  'channel.introQuestions': 'Haz aquí tu pregunta. Accord IA puede redactar una respuesta con los materiales de clase, y el personal revisa cada respuesta antes de publicarla.',
  'composer.mentionHint': 'Las personas que menciones recibirán una notificación.',
  'create.aiQuestionHelp': 'Accord IA redacta aquí respuestas a las preguntas para que el personal las apruebe.',
  'create.topicAiHelp': 'Accord IA redacta respuestas aquí y el personal las aprueba antes de publicarlas.',
  'temporary.title': 'Elige tu propia contraseña',
  'temporary.body': 'Has entrado con una contraseña temporal. Cámbiala por una que solo tú conozcas.',
  'temporary.confirm': 'Repite la nueva contraseña',
  'temporary.mismatch': 'Las contraseñas no coinciden.',
  'temporary.save': 'Guardar y continuar',
  'welcome.title': 'Te damos la bienvenida a {workspace}',
  'welcome.ask': 'Haz tus preguntas en #{channel}. También puedes preguntar sin mostrar tu nombre.',
  'welcome.library': 'Mira primero en la biblioteca de respuestas. Quizá tu pregunta ya tenga respuesta.',
  'welcome.later': 'Echar un vistazo',
  'welcome.askNow': 'Hacer una pregunta',
  'channel.whoHasAccess': 'Quién tiene acceso ({count})',
  'channel.access.admin': 'Administrador',
  'channel.access.invited': 'Invitado',
  'channel.access.group': 'Mediante un grupo',
  'channel.removeAccess': 'Quitar',
  'channel.removeConfirm': '¿Quitar a {name} de #{channel}? Dejará de ver sus mensajes.',
  'channel.removed': '{name} ya no tiene acceso.',
  'channel.stillInGroup': '{name} sigue teniendo acceso mediante un grupo. Quítalo también del grupo.',
});
Object.assign(fr, {
  'message.openQuestion': 'Question ouverte',
  'message.answered': 'Répondue',
  'message.resolved': 'Résolue',
  'message.stage.drafting': 'Réponse en préparation',
  'message.stage.review': 'En attente de vérification par l’équipe',
  'message.stage.staff': 'En attente de réponse de l’équipe',
  'similar.title': 'Cette question a peut-être déjà une réponse',
  'similar.hide': 'Masquer les suggestions',
  'similar.open': 'Ouvrir la conversation',
  'auth.username': 'Nom d’utilisateur',
  'auth.usernameOptional': 'Nom d’utilisateur (facultatif)',
  'auth.usernameHelp': 'Les autres vous mentionnent ainsi, par exemple @sam. Laissez vide pour en créer un à partir de votre nom.',
  'settings.usernameHelp': 'Unique dans cet espace de travail. Les autres l’utilisent pour vous mentionner.',
  'channel.introQuestions': 'Posez votre question ici. Accord IA peut rédiger une réponse à partir des supports de cours, et l’équipe vérifie chaque réponse avant sa publication.',
  'composer.mentionHint': 'Les personnes mentionnées reçoivent une notification.',
  'create.aiQuestionHelp': 'Accord IA rédige ici des réponses aux questions, que l’équipe approuve.',
  'create.topicAiHelp': 'Accord IA rédige ici des réponses, que l’équipe approuve avant publication.',
  'temporary.title': 'Choisissez votre propre mot de passe',
  'temporary.body': 'Vous êtes connecté avec un mot de passe temporaire. Remplacez-le par un mot de passe connu de vous seul.',
  'temporary.confirm': 'Répétez le nouveau mot de passe',
  'temporary.mismatch': 'Les mots de passe ne correspondent pas.',
  'temporary.save': 'Enregistrer et continuer',
  'welcome.title': 'Bienvenue dans {workspace}',
  'welcome.ask': 'Posez vos questions dans #{channel}. Vous pouvez aussi le faire sans afficher votre nom.',
  'welcome.library': 'Consultez d’abord la bibliothèque de réponses. Votre question y a peut-être déjà une réponse.',
  'welcome.later': 'Découvrir d’abord',
  'welcome.askNow': 'Poser une question',
  'channel.whoHasAccess': 'Qui a accès ({count})',
  'channel.access.admin': 'Administrateur',
  'channel.access.invited': 'Invité',
  'channel.access.group': 'Par un groupe',
  'channel.removeAccess': 'Retirer',
  'channel.removeConfirm': 'Retirer {name} de #{channel} ? Cette personne ne verra plus ses messages.',
  'channel.removed': '{name} n’a plus accès.',
  'channel.stillInGroup': '{name} a toujours accès par un groupe. Retirez aussi cette personne du groupe.',
});
Object.assign(ar, {
  'message.openQuestion': 'سؤال مفتوح',
  'message.answered': 'تمت الإجابة',
  'message.resolved': 'تم الحل',
  'message.stage.drafting': 'يجري إعداد الإجابة',
  'message.stage.review': 'بانتظار مراجعة الطاقم',
  'message.stage.staff': 'بانتظار إجابة الطاقم',
  'similar.title': 'قد تكون الإجابة موجودة بالفعل',
  'similar.hide': 'إخفاء الاقتراحات',
  'similar.open': 'فتح المحادثة',
  'auth.username': 'اسم المستخدم',
  'auth.usernameOptional': 'اسم المستخدم (اختياري)',
  'auth.usernameHelp': 'يشير إليك الآخرون به، مثل ‎@sam. اتركه فارغًا لإنشاء اسم من اسمك.',
  'settings.usernameHelp': 'فريد في مساحة العمل هذه. يستخدمه الآخرون للإشارة إليك.',
  'channel.introQuestions': 'اطرح سؤالك هنا. يمكن لـ Accord AI صياغة إجابة من مواد الصف، ويراجع الطاقم كل إجابة قبل نشرها.',
  'composer.mentionHint': 'يتلقى من تشير إليهم إشعارًا.',
  'create.aiQuestionHelp': 'يصوغ Accord AI هنا إجابات عن الأسئلة ليعتمدها الطاقم.',
  'create.topicAiHelp': 'يصوغ Accord AI الإجابات هنا، ويعتمدها الطاقم قبل النشر.',
  'temporary.title': 'اختر كلمة مرورك الخاصة',
  'temporary.body': 'لقد سجّلت الدخول بكلمة مرور مؤقتة. استبدلها بكلمة لا يعرفها سواك.',
  'temporary.confirm': 'أعد كتابة كلمة المرور الجديدة',
  'temporary.mismatch': 'كلمتا المرور غير متطابقتين.',
  'temporary.save': 'حفظ ومتابعة',
  'welcome.title': 'مرحبًا بك في {workspace}',
  'welcome.ask': 'اطرح أسئلتك في #{channel}. يمكنك أيضًا السؤال دون إظهار اسمك.',
  'welcome.library': 'ابحث أولًا في مكتبة الإجابات، فقد تكون إجابة سؤالك موجودة.',
  'welcome.later': 'إلقاء نظرة أولًا',
  'welcome.askNow': 'طرح سؤال',
  'channel.whoHasAccess': 'من لديه حق الوصول ({count})',
  'channel.access.admin': 'مشرف',
  'channel.access.invited': 'مدعو',
  'channel.access.group': 'عبر مجموعة',
  'channel.removeAccess': 'إزالة',
  'channel.removeConfirm': 'إزالة {name} من #{channel}؟ لن يرى رسائلها بعد الآن.',
  'channel.removed': 'لم يعد لدى {name} حق الوصول.',
  'channel.stillInGroup': 'ما زال لدى {name} حق الوصول عبر مجموعة. أزله من المجموعة أيضًا.',
});

Object.assign(en, {
  'welcome.reviewed': 'Staff check every AI answer before you see it, so it can take a little while. Until then, you may see matching course passages.',
  'passages.title': 'From your course materials',
  'passages.notReviewed': 'Not yet reviewed',
  'passages.help': 'Found automatically while you wait. Staff have not checked that this answers your question.',
  'passages.page': 'page {page}',
  'passages.open': 'Open the page',
  'notify.title': 'Hear when your question is answered',
  'notify.body': 'Get answers, replies, mentions, and announcements outside the app. You can change this in your profile.',
  'notify.email': 'Email me',
  'notify.emailOn': 'Email is on',
  'notify.push': 'Notify me on this device',
  'notify.pushOn': 'On for this device',
  'notify.denied': 'This browser is blocking notifications. Allow them for this site in the browser’s settings.',
});
Object.assign(es, {
  'welcome.reviewed': 'El personal revisa cada respuesta de la IA antes de que la veas, así que puede tardar un poco. Mientras tanto, quizá veas fragmentos del material de clase.',
  'passages.title': 'De tus materiales de clase',
  'passages.notReviewed': 'Sin revisar todavía',
  'passages.help': 'Encontrado automáticamente mientras esperas. El personal no ha comprobado que responda a tu pregunta.',
  'passages.page': 'página {page}',
  'passages.open': 'Abrir la página',
  'notify.title': 'Entérate cuando respondan a tu pregunta',
  'notify.body': 'Recibe respuestas, menciones y anuncios fuera de la aplicación. Puedes cambiarlo en tu perfil.',
  'notify.email': 'Avisarme por correo',
  'notify.emailOn': 'Correo activado',
  'notify.push': 'Avisarme en este dispositivo',
  'notify.pushOn': 'Activado en este dispositivo',
  'notify.denied': 'Este navegador bloquea las notificaciones. Permítelas para este sitio en los ajustes del navegador.',
});
Object.assign(fr, {
  'welcome.reviewed': 'L’équipe vérifie chaque réponse de l’IA avant que vous la voyiez ; cela peut prendre un peu de temps. En attendant, des extraits du cours peuvent s’afficher.',
  'passages.title': 'Dans vos supports de cours',
  'passages.notReviewed': 'Pas encore vérifié',
  'passages.help': 'Trouvé automatiquement en attendant. L’équipe n’a pas vérifié que cela répond à votre question.',
  'passages.page': 'page {page}',
  'passages.open': 'Ouvrir la page',
  'notify.title': 'Soyez prévenu quand une réponse arrive',
  'notify.body': 'Recevez les réponses, mentions et annonces en dehors de l’application. Vous pouvez modifier ce choix dans votre profil.',
  'notify.email': 'M’avertir par e-mail',
  'notify.emailOn': 'E-mail activé',
  'notify.push': 'M’avertir sur cet appareil',
  'notify.pushOn': 'Activé sur cet appareil',
  'notify.denied': 'Ce navigateur bloque les notifications. Autorisez-les pour ce site dans les réglages du navigateur.',
});
Object.assign(ar, {
  'welcome.reviewed': 'يراجع الطاقم كل إجابة من الذكاء الاصطناعي قبل أن تراها، لذا قد يستغرق الأمر بعض الوقت. وحتى ذلك الحين، قد تظهر لك مقاطع مطابقة من مواد المقرر.',
  'passages.title': 'من مواد مقررك',
  'passages.notReviewed': 'لم تُراجع بعد',
  'passages.help': 'عُثر عليها تلقائيًا أثناء انتظارك. لم يتحقق الطاقم من أنها تجيب عن سؤالك.',
  'passages.page': 'صفحة {page}',
  'passages.open': 'فتح الصفحة',
  'notify.title': 'اعرف متى تتم الإجابة عن سؤالك',
  'notify.body': 'تلقَّ الإجابات والردود والإشارات والإعلانات خارج التطبيق. يمكنك تغيير ذلك في ملفك الشخصي.',
  'notify.email': 'أرسل لي بريدًا إلكترونيًا',
  'notify.emailOn': 'البريد الإلكتروني مفعّل',
  'notify.push': 'أشعرني على هذا الجهاز',
  'notify.pushOn': 'مفعّل على هذا الجهاز',
  'notify.denied': 'يحظر هذا المتصفح الإشعارات. اسمح بها لهذا الموقع من إعدادات المتصفح.',
});

Object.assign(en, {
  'nav.study': 'Study',
  'study.title': 'Study',
  'study.course': 'Course',
  'study.howLong': 'How long have you got?',
  'study.minutes': 'minutes',
  'study.min': '{count} min',
  'study.minLeft': '{count} min left',
  'study.plan': 'Your next {count} minutes',
  'study.planLong': 'The next lesson takes {count} minutes',
  'study.planLongHelp': 'You can stop at any point. Your place is saved.',
  'study.start': 'Start',
  'study.continue': 'Continue',
  'study.next': 'Next',
  'study.back': 'Back',
  'study.nextLesson': 'Next lesson',
  'study.finish': 'Finish',
  'study.stop': 'Stop here. Your place is saved',
  'study.progress': 'Progress in this lesson',
  'study.lost': 'I’m lost',
  'study.lostDraft': 'I’m stuck on the lesson “{lesson}”. ',
  'study.source': 'From your course: {source}',
  'study.notSaved': 'Your place could not be saved. Check your connection and try again.',
  'study.doneTitle': 'Done. That counts.',
  'study.doneBody': 'You finished:',
  'study.backToStudy': 'Back to Study',
  'study.allDone': 'You’ve finished every lesson',
  'study.allDoneBody': 'You can open any lesson again from the list.',
  'study.whereYouAre': 'Where you are',
  'study.doneCount': '{done} of {total} done',
  'study.state.started': 'Started',
  'study.state.done': 'Done',
  'study.state.updated': 'Updated',
  'study.emptyTitle': 'No lessons yet',
  'study.emptyBody': 'Your lessons will appear here when your school publishes them.',
});
Object.assign(es, {
  'nav.study': 'Estudiar',
  'study.title': 'Estudiar',
  'study.course': 'Curso',
  'study.howLong': '¿Cuánto tiempo tienes?',
  'study.minutes': 'minutos',
  'study.min': '{count} min',
  'study.minLeft': 'Quedan {count} min',
  'study.plan': 'Tus próximos {count} minutos',
  'study.planLong': 'La siguiente lección dura {count} minutos',
  'study.planLongHelp': 'Puedes parar cuando quieras. Se guarda por dónde vas.',
  'study.start': 'Empezar',
  'study.continue': 'Continuar',
  'study.next': 'Siguiente',
  'study.back': 'Atrás',
  'study.nextLesson': 'Siguiente lección',
  'study.finish': 'Terminar',
  'study.stop': 'Parar aquí. Se guarda por dónde vas',
  'study.progress': 'Progreso en esta lección',
  'study.lost': 'No lo entiendo',
  'study.lostDraft': 'Estoy atascado en la lección «{lesson}». ',
  'study.source': 'De tu curso: {source}',
  'study.notSaved': 'No se pudo guardar por dónde vas. Comprueba tu conexión e inténtalo de nuevo.',
  'study.doneTitle': 'Hecho. Eso cuenta.',
  'study.doneBody': 'Has terminado:',
  'study.backToStudy': 'Volver a Estudiar',
  'study.allDone': 'Has terminado todas las lecciones',
  'study.allDoneBody': 'Puedes volver a abrir cualquier lección desde la lista.',
  'study.whereYouAre': 'Por dónde vas',
  'study.doneCount': '{done} de {total} hechas',
  'study.state.started': 'Empezada',
  'study.state.done': 'Hecha',
  'study.state.updated': 'Actualizada',
  'study.emptyTitle': 'Aún no hay lecciones',
  'study.emptyBody': 'Tus lecciones aparecerán aquí cuando tu centro las publique.',
});
Object.assign(fr, {
  'nav.study': 'Étudier',
  'study.title': 'Étudier',
  'study.course': 'Cours',
  'study.howLong': 'De combien de temps disposez-vous ?',
  'study.minutes': 'minutes',
  'study.min': '{count} min',
  'study.minLeft': '{count} min restantes',
  'study.plan': 'Vos {count} prochaines minutes',
  'study.planLong': 'La prochaine leçon dure {count} minutes',
  'study.planLongHelp': 'Vous pouvez vous arrêter à tout moment. Votre place est enregistrée.',
  'study.start': 'Commencer',
  'study.continue': 'Continuer',
  'study.next': 'Suivant',
  'study.back': 'Retour',
  'study.nextLesson': 'Leçon suivante',
  'study.finish': 'Terminer',
  'study.stop': 'S’arrêter ici. Votre place est enregistrée',
  'study.progress': 'Progression dans cette leçon',
  'study.lost': 'Je suis perdu',
  'study.lostDraft': 'Je bloque sur la leçon « {lesson} ». ',
  'study.source': 'Tiré de votre cours : {source}',
  'study.notSaved': 'Votre place n’a pas pu être enregistrée. Vérifiez votre connexion et réessayez.',
  'study.doneTitle': 'C’est fait. Ça compte.',
  'study.doneBody': 'Vous avez terminé :',
  'study.backToStudy': 'Retour à Étudier',
  'study.allDone': 'Vous avez terminé toutes les leçons',
  'study.allDoneBody': 'Vous pouvez rouvrir n’importe quelle leçon depuis la liste.',
  'study.whereYouAre': 'Où vous en êtes',
  'study.doneCount': '{done} sur {total} terminées',
  'study.state.started': 'Commencée',
  'study.state.done': 'Terminée',
  'study.state.updated': 'Mise à jour',
  'study.emptyTitle': 'Pas encore de leçons',
  'study.emptyBody': 'Vos leçons apparaîtront ici dès que votre école les publiera.',
});
Object.assign(ar, {
  'nav.study': 'الدراسة',
  'study.title': 'الدراسة',
  'study.course': 'الدورة',
  'study.howLong': 'كم من الوقت لديك؟',
  'study.minutes': 'دقيقة',
  'study.min': '{count} د',
  'study.minLeft': 'بقي {count} د',
  'study.plan': 'دقائقك الـ {count} القادمة',
  'study.planLong': 'يستغرق الدرس التالي {count} دقيقة',
  'study.planLongHelp': 'يمكنك التوقف في أي وقت. سيُحفظ موضعك.',
  'study.start': 'ابدأ',
  'study.continue': 'تابع',
  'study.next': 'التالي',
  'study.back': 'رجوع',
  'study.nextLesson': 'الدرس التالي',
  'study.finish': 'إنهاء',
  'study.stop': 'توقف هنا. سيُحفظ موضعك',
  'study.progress': 'التقدم في هذا الدرس',
  'study.lost': 'لم أفهم',
  'study.lostDraft': 'لم أفهم الدرس "{lesson}". ',
  'study.source': 'من دورتك: {source}',
  'study.notSaved': 'تعذر حفظ موضعك. تحقق من الاتصال وحاول مرة أخرى.',
  'study.doneTitle': 'أحسنت. كل خطوة مهمة.',
  'study.doneBody': 'لقد أنهيت:',
  'study.backToStudy': 'العودة إلى الدراسة',
  'study.allDone': 'لقد أنهيت جميع الدروس',
  'study.allDoneBody': 'يمكنك فتح أي درس مرة أخرى من القائمة.',
  'study.whereYouAre': 'أين وصلت',
  'study.doneCount': 'أُنجز {done} من {total}',
  'study.state.started': 'بدأ',
  'study.state.done': 'تم',
  'study.state.updated': 'محدّث',
  'study.emptyTitle': 'لا توجد دروس بعد',
  'study.emptyBody': 'ستظهر دروسك هنا عندما تنشرها مدرستك.',
});

Object.assign(en, {
  'practice.open': '{count} practice questions (optional)',
  'practice.best': 'Best: {best} of {total}',
  'practice.optional': 'Optional practice. Skip any question you like.',
  'practice.position': '{at} of {total}',
  'practice.skip': 'Skip',
  'practice.leave': 'Leave practice',
  'practice.right': 'That’s right',
  'practice.notQuite': 'Not quite',
  'practice.seeResult': 'See result',
  'practice.score': '{right} of {total} right',
  'practice.skippedCount': 'You skipped {count}.',
  'practice.readAgain': 'Worth another look',
  'practice.allRight': 'You got every one. Well done.',
});
Object.assign(es, {
  'practice.open': '{count} preguntas de práctica (opcional)',
  'practice.best': 'Mejor: {best} de {total}',
  'practice.optional': 'Práctica opcional. Sáltate las preguntas que quieras.',
  'practice.position': '{at} de {total}',
  'practice.skip': 'Saltar',
  'practice.leave': 'Salir de la práctica',
  'practice.right': 'Correcto',
  'practice.notQuite': 'No exactamente',
  'practice.seeResult': 'Ver resultado',
  'practice.score': '{right} de {total} correctas',
  'practice.skippedCount': 'Te saltaste {count}.',
  'practice.readAgain': 'Merece otro vistazo',
  'practice.allRight': 'Las acertaste todas. Muy bien.',
});
Object.assign(fr, {
  'practice.open': '{count} questions d’entraînement (facultatif)',
  'practice.best': 'Meilleur : {best} sur {total}',
  'practice.optional': 'Entraînement facultatif. Passez les questions que vous voulez.',
  'practice.position': '{at} sur {total}',
  'practice.skip': 'Passer',
  'practice.leave': 'Quitter l’entraînement',
  'practice.right': 'C’est juste',
  'practice.notQuite': 'Pas tout à fait',
  'practice.seeResult': 'Voir le résultat',
  'practice.score': '{right} sur {total} justes',
  'practice.skippedCount': 'Vous en avez passé {count}.',
  'practice.readAgain': 'À revoir',
  'practice.allRight': 'Tout est juste. Bravo.',
});
Object.assign(ar, {
  'practice.open': '{count} أسئلة تدريب (اختياري)',
  'practice.best': 'الأفضل: {best} من {total}',
  'practice.optional': 'تدريب اختياري. يمكنك تخطي أي سؤال.',
  'practice.position': '{at} من {total}',
  'practice.skip': 'تخطٍ',
  'practice.leave': 'مغادرة التدريب',
  'practice.right': 'إجابة صحيحة',
  'practice.notQuite': 'ليس تمامًا',
  'practice.seeResult': 'عرض النتيجة',
  'practice.score': '{right} من {total} صحيحة',
  'practice.skippedCount': 'تخطيت {count}.',
  'practice.readAgain': 'يستحق المراجعة',
  'practice.allRight': 'أجبت عنها كلها. أحسنت.',
});

Object.assign(en, {
  'tutor.intro': 'Ask {name} anything about the course. It answers from your course material straight away. Answers aren\'t checked by a tutor, so tap “Ask a tutor” under any answer you want a person to look at.',
  'tutor.theTutor': 'the AI tutor',
  'welcome.tutor': 'For quick help any time, chat privately with {name}. Its answers come from AI straight away, aren\'t checked by a tutor, and you can pass any of them to a tutor.',
  'tutor.tab': 'AI tutor',
  'tutor.tag': 'AI',
  'tutor.open': 'Chat privately with {name}',
  'tutor.privacy': 'Answers come from AI and aren\'t checked by a tutor. Course staff can read this chat.',
  'tutor.left': '{left} of {total} answers left today.',
  'tutor.staffNote': 'You\'re reading {name}\'s private tutor chat. Anything you write here goes to them.',
  'tutor.aStudent': 'a student',
  'tutor.askTutor': 'Ask a tutor',
  'tutor.sent': 'Sent to your tutors. Their answer will appear here.',
  'tutor.sentNotice': 'Sent to your tutors.',
  'tutor.checked': 'Checked by a tutor',
  'tutor.checkedBy': 'Checked by {name}',
  'tutor.chats': 'Tutor chats',
  'tutor.chatWith': '{name}\'s tutor chat',
  'tutor.waiting': 'Questions waiting for a tutor',
  'tutor.all': 'All {count} chats',
  'tutor.fewer': 'Show fewer',
  'tutor.privateChat': 'Private tutor chat',
  'tutor.loading': 'Loading…',
  'tutor.saved': 'AI tutor settings saved.',
  'tutor.settingsTitle': 'AI tutor',
  'tutor.settingsHelp': 'Each student gets a private chat with the AI tutor. Answers come at once and are marked as not checked by a tutor. Students can send any answer to your review queue with “Ask a tutor”.',
  'tutor.enable': 'Turn on the AI tutor',
  'tutor.enableHelp': 'Students see it in the sidebar, under Study.',
  'tutor.name': 'Name',
  'tutor.colour': 'Picture',
  'tutor.personality': 'Personality',
  'tutor.personalityHelp': 'How it talks to students. It always teaches from the course material and says when it isn\'t sure.',
  'tutor.material': 'Course material it uses',
  'tutor.materialHelp': 'Knowledge-base tags it may search. Leave empty to search everything. Published course packs are tagged with their course and module.',
  'tutor.limit': 'Answers per student per day',
  'tutor.limitHelp': 'Counted over the last 24 hours. 0 means no limit.',
  'tutor.model': 'Model',
  'tutor.modelPlaceholder': 'Same as the workspace',
  'tutor.modelHelp': 'Optional. Uses the chat provider set in AI & providers, with this model name instead.',
  'tutor.privacyAdmin': 'Admins and reviewers can read every tutor chat, and students are told so in the chat. Tutor chats never go into the shared answer library.',
  'tutor.save': 'Save',
  'tutor.saving': 'Saving…',
  'channel.aiInstant': 'AI answers · not reviewed',
  'study.removeFromPlan': 'Remove from my plan',
  'create.autoPublish': 'Publish AI answers without review',
  'create.autoPublishHelp': 'Answers appear at once, marked as not checked by a tutor. They are never saved as approved answers.',
  'message.aiUnchecked': 'AI · not checked by a tutor',
  'message.aiUncheckedHelp': 'Published without review because this channel allows it. It may contain mistakes.',
  'settings.reviewTitle': 'Reviewing AI answers',
  'settings.reviewHelp': 'AI answers wait for an admin\'s approval. To let them go out without review in one channel, open that channel\'s settings and turn on “Publish AI answers without review”.',
});
Object.assign(es, {
  'tutor.intro': 'Pregunta a {name} lo que quieras del curso. Responde al momento con el material del curso. Ningún tutor revisa las respuestas, así que pulsa «Preguntar a un tutor» bajo cualquier respuesta que quieras que vea una persona.',
  'tutor.theTutor': 'el tutor de IA',
  'welcome.tutor': 'Para ayuda rápida, chatea en privado con {name}. Sus respuestas vienen de la IA al instante, ningún tutor las revisa y puedes pasar cualquiera a un tutor.',
  'tutor.tab': 'Tutor de IA',
  'tutor.tag': 'IA',
  'tutor.open': 'Chatea en privado con {name}',
  'tutor.privacy': 'Las respuestas vienen de la IA y ningún tutor las revisa. El personal del curso puede leer este chat.',
  'tutor.left': 'Te quedan {left} de {total} respuestas hoy.',
  'tutor.staffNote': 'Estás leyendo el chat privado de tutoría de {name}. Lo que escribas aquí le llegará.',
  'tutor.aStudent': 'un estudiante',
  'tutor.askTutor': 'Preguntar a un tutor',
  'tutor.sent': 'Enviado a tus tutores. Su respuesta aparecerá aquí.',
  'tutor.sentNotice': 'Enviado a tus tutores.',
  'tutor.checked': 'Revisado por un tutor',
  'tutor.checkedBy': 'Revisado por {name}',
  'tutor.chats': 'Chats de tutoría',
  'tutor.chatWith': 'Chat de tutoría de {name}',
  'tutor.waiting': 'Preguntas esperando a un tutor',
  'tutor.all': 'Los {count} chats',
  'tutor.fewer': 'Mostrar menos',
  'tutor.privateChat': 'Chat privado de tutoría',
  'tutor.loading': 'Cargando…',
  'tutor.saved': 'Ajustes del tutor de IA guardados.',
  'tutor.settingsTitle': 'Tutor de IA',
  'tutor.settingsHelp': 'Cada estudiante tiene un chat privado con el tutor de IA. Las respuestas llegan al instante y se marcan como no revisadas. Con «Preguntar a un tutor» pueden enviar cualquier respuesta a vuestra cola de revisión.',
  'tutor.enable': 'Activar el tutor de IA',
  'tutor.enableHelp': 'Los estudiantes lo ven en la barra lateral, bajo Estudio.',
  'tutor.name': 'Nombre',
  'tutor.colour': 'Imagen',
  'tutor.personality': 'Personalidad',
  'tutor.personalityHelp': 'Cómo habla con los estudiantes. Siempre enseña con el material del curso y avisa cuando no está seguro.',
  'tutor.material': 'Material del curso que usa',
  'tutor.materialHelp': 'Etiquetas de la base de conocimiento que puede consultar. Déjalo vacío para buscar en todo. Los paquetes de curso publicados llevan la etiqueta de su curso y módulo.',
  'tutor.limit': 'Respuestas por estudiante al día',
  'tutor.limitHelp': 'Se cuentan las últimas 24 horas. 0 significa sin límite.',
  'tutor.model': 'Modelo',
  'tutor.modelPlaceholder': 'El del espacio de trabajo',
  'tutor.modelHelp': 'Opcional. Usa el proveedor de chat de IA y proveedores, con este nombre de modelo.',
  'tutor.privacyAdmin': 'Los administradores y revisores pueden leer todos los chats de tutoría, y los estudiantes lo saben. Estos chats nunca pasan a la biblioteca de respuestas compartida.',
  'tutor.save': 'Guardar',
  'tutor.saving': 'Guardando…',
  'channel.aiInstant': 'Respuestas de IA · sin revisión',
  'study.removeFromPlan': 'Quitar de mi plan',
  'create.autoPublish': 'Publicar respuestas de IA sin revisión',
  'create.autoPublishHelp': 'Las respuestas aparecen al instante, marcadas como no revisadas por un tutor. Nunca se guardan como respuestas aprobadas.',
  'message.aiUnchecked': 'IA · no revisada por un tutor',
  'message.aiUncheckedHelp': 'Publicada sin revisión porque este canal lo permite. Puede contener errores.',
  'settings.reviewTitle': 'Revisión de respuestas de IA',
  'settings.reviewHelp': 'Las respuestas de IA esperan la aprobación de un administrador. Para publicarlas sin revisión en un canal, abre los ajustes de ese canal y activa «Publicar respuestas de IA sin revisión».',
});
Object.assign(fr, {
  'tutor.intro': 'Posez à {name} toutes vos questions sur le cours. Il répond aussitôt à partir du contenu du cours. Les réponses ne sont pas vérifiées par un tuteur : touchez « Demander à un tuteur » sous toute réponse qu’une personne devrait voir.',
  'tutor.theTutor': 'le tuteur IA',
  'welcome.tutor': 'Pour une aide rapide, discutez en privé avec {name}. Ses réponses viennent aussitôt de l’IA, ne sont pas vérifiées par un tuteur, et vous pouvez transmettre n’importe laquelle à un tuteur.',
  'tutor.tab': 'Tuteur IA',
  'tutor.tag': 'IA',
  'tutor.open': 'Discuter en privé avec {name}',
  'tutor.privacy': 'Les réponses viennent de l’IA et ne sont pas vérifiées par un tuteur. L’équipe du cours peut lire cette discussion.',
  'tutor.left': 'Il vous reste {left} réponses sur {total} aujourd’hui.',
  'tutor.staffNote': 'Vous lisez la discussion privée de {name} avec le tuteur. Ce que vous écrivez ici lui parvient.',
  'tutor.aStudent': 'un étudiant',
  'tutor.askTutor': 'Demander à un tuteur',
  'tutor.sent': 'Envoyé à vos tuteurs. Leur réponse apparaîtra ici.',
  'tutor.sentNotice': 'Envoyé à vos tuteurs.',
  'tutor.checked': 'Vérifié par un tuteur',
  'tutor.checkedBy': 'Vérifié par {name}',
  'tutor.chats': 'Discussions tuteur',
  'tutor.chatWith': 'Discussion tuteur de {name}',
  'tutor.waiting': 'Questions en attente d’un tuteur',
  'tutor.all': 'Les {count} discussions',
  'tutor.fewer': 'Afficher moins',
  'tutor.privateChat': 'Discussion privée avec le tuteur',
  'tutor.loading': 'Chargement…',
  'tutor.saved': 'Réglages du tuteur IA enregistrés.',
  'tutor.settingsTitle': 'Tuteur IA',
  'tutor.settingsHelp': 'Chaque étudiant a une discussion privée avec le tuteur IA. Les réponses arrivent aussitôt et sont signalées comme non vérifiées. Avec « Demander à un tuteur », un étudiant envoie une réponse dans votre file de relecture.',
  'tutor.enable': 'Activer le tuteur IA',
  'tutor.enableHelp': 'Les étudiants le voient dans la barre latérale, sous Étudier.',
  'tutor.name': 'Nom',
  'tutor.colour': 'Image',
  'tutor.personality': 'Personnalité',
  'tutor.personalityHelp': 'Sa façon de parler aux étudiants. Il enseigne toujours à partir du cours et dit quand il n’est pas sûr.',
  'tutor.material': 'Contenu du cours utilisé',
  'tutor.materialHelp': 'Balises de la base de connaissances qu’il peut consulter. Laissez vide pour tout chercher. Les packs de cours publiés portent la balise de leur cours et module.',
  'tutor.limit': 'Réponses par étudiant et par jour',
  'tutor.limitHelp': 'Comptées sur les dernières 24 heures. 0 signifie sans limite.',
  'tutor.model': 'Modèle',
  'tutor.modelPlaceholder': 'Celui de l’espace de travail',
  'tutor.modelHelp': 'Facultatif. Utilise le fournisseur de chat défini dans IA et fournisseurs, avec ce nom de modèle.',
  'tutor.privacyAdmin': 'Les administrateurs et relecteurs peuvent lire toutes les discussions tuteur, et les étudiants en sont informés. Elles ne vont jamais dans la bibliothèque de réponses partagée.',
  'tutor.save': 'Enregistrer',
  'tutor.saving': 'Enregistrement…',
  'channel.aiInstant': 'Réponses IA · sans relecture',
  'study.removeFromPlan': 'Retirer de mon plan',
  'create.autoPublish': 'Publier les réponses de l’IA sans relecture',
  'create.autoPublishHelp': 'Les réponses apparaissent aussitôt, signalées comme non vérifiées par un tuteur. Elles ne sont jamais enregistrées comme réponses approuvées.',
  'message.aiUnchecked': 'IA · non vérifiée par un tuteur',
  'message.aiUncheckedHelp': 'Publiée sans relecture car ce canal le permet. Elle peut contenir des erreurs.',
  'settings.reviewTitle': 'Relecture des réponses de l’IA',
  'settings.reviewHelp': 'Les réponses de l’IA attendent l’approbation d’un administrateur. Pour les publier sans relecture dans un canal, ouvrez ses paramètres et activez « Publier les réponses de l’IA sans relecture ».',
});
Object.assign(ar, {
  'tutor.intro': 'اسأل {name} عن أي شيء في الدورة. يجيب فورًا من مادة الدورة. لا يراجع معلم الإجابات، فاضغط «اسأل معلمًا» تحت أي إجابة تريد أن يطّلع عليها شخص.',
  'tutor.theTutor': 'المعلم الذكي',
  'welcome.tutor': 'للمساعدة السريعة، تحدّث بشكل خاص مع {name}. إجاباته من الذكاء الاصطناعي فورًا ولا يراجعها معلم، ويمكنك تحويل أي منها إلى معلم.',
  'tutor.tab': 'المعلم الذكي',
  'tutor.tag': 'ذكاء',
  'tutor.open': 'محادثة خاصة مع {name}',
  'tutor.privacy': 'الإجابات من الذكاء الاصطناعي ولا يراجعها معلم. يمكن لطاقم الدورة قراءة هذه المحادثة.',
  'tutor.left': 'تبقّى لك اليوم {left} من {total} إجابة.',
  'tutor.staffNote': 'أنت تقرأ محادثة {name} الخاصة مع المعلم. ما تكتبه هنا يصل إليه.',
  'tutor.aStudent': 'طالب',
  'tutor.askTutor': 'اسأل معلمًا',
  'tutor.sent': 'أُرسل إلى معلميك. ستظهر إجابتهم هنا.',
  'tutor.sentNotice': 'أُرسل إلى معلميك.',
  'tutor.checked': 'راجعه معلم',
  'tutor.checkedBy': 'راجعه {name}',
  'tutor.chats': 'محادثات المعلم',
  'tutor.chatWith': 'محادثة {name} مع المعلم',
  'tutor.waiting': 'أسئلة بانتظار معلم',
  'tutor.all': 'كل المحادثات ({count})',
  'tutor.fewer': 'عرض أقل',
  'tutor.privateChat': 'محادثة خاصة مع المعلم',
  'tutor.loading': 'جارٍ التحميل…',
  'tutor.saved': 'حُفظت إعدادات المعلم الذكي.',
  'tutor.settingsTitle': 'المعلم الذكي',
  'tutor.settingsHelp': 'لكل طالب محادثة خاصة مع المعلم الذكي. تصل الإجابات فورًا مع إشارة إلى أن معلمًا لم يراجعها. وبزر «اسأل معلمًا» يرسل الطالب أي إجابة إلى قائمة المراجعة لديكم.',
  'tutor.enable': 'تفعيل المعلم الذكي',
  'tutor.enableHelp': 'يظهر للطلاب في الشريط الجانبي تحت «الدراسة».',
  'tutor.name': 'الاسم',
  'tutor.colour': 'الصورة',
  'tutor.personality': 'الشخصية',
  'tutor.personalityHelp': 'طريقته في الحديث مع الطلاب. يدرّس دائمًا من مادة الدورة ويقول متى لا يكون متأكدًا.',
  'tutor.material': 'مادة الدورة التي يستخدمها',
  'tutor.materialHelp': 'وسوم قاعدة المعرفة التي يمكنه البحث فيها. اتركها فارغة للبحث في كل شيء. تحمل حزم الدورة المنشورة وسم دورتها ووحدتها.',
  'tutor.limit': 'الإجابات لكل طالب يوميًا',
  'tutor.limitHelp': 'تُحسب على آخر 24 ساعة. 0 يعني بلا حد.',
  'tutor.model': 'النموذج',
  'tutor.modelPlaceholder': 'نموذج مساحة العمل',
  'tutor.modelHelp': 'اختياري. يستخدم مزود المحادثة المحدد في «الذكاء الاصطناعي والمزودون» باسم هذا النموذج.',
  'tutor.privacyAdmin': 'يمكن للمشرفين والمراجعين قراءة كل محادثات المعلم، ويُبلَّغ الطلاب بذلك. ولا تدخل هذه المحادثات مكتبة الإجابات المشتركة أبدًا.',
  'tutor.save': 'حفظ',
  'tutor.saving': 'جارٍ الحفظ…',
  'channel.aiInstant': 'إجابات الذكاء الاصطناعي · دون مراجعة',
  'study.removeFromPlan': 'إزالة من خطتي',
  'create.autoPublish': 'نشر إجابات الذكاء الاصطناعي دون مراجعة',
  'create.autoPublishHelp': 'تظهر الإجابات فورًا مع إشارة إلى أن معلمًا لم يراجعها، ولا تُحفظ أبدًا كإجابات معتمدة.',
  'message.aiUnchecked': 'ذكاء اصطناعي · لم يراجعها معلم',
  'message.aiUncheckedHelp': 'نُشرت دون مراجعة لأن هذه القناة تسمح بذلك. قد تحتوي على أخطاء.',
  'settings.reviewTitle': 'مراجعة إجابات الذكاء الاصطناعي',
  'settings.reviewHelp': 'تنتظر إجابات الذكاء الاصطناعي موافقة مشرف. لنشرها دون مراجعة في قناة ما، افتح إعدادات تلك القناة وفعّل «نشر إجابات الذكاء الاصطناعي دون مراجعة».',
});

const dictionaries: Record<Locale, Dictionary> = { en, es, fr, ar };

export function hasStoredLocale(): boolean {
  try {
    return isLocale(localStorage.getItem('accord.locale'));
  } catch {
    return false;
  }
}

export const localeNames: Record<Locale, string> = {
  en: 'English',
  es: 'Español',
  fr: 'Français',
  ar: 'العربية',
};

function isLocale(value: string | null | undefined): value is Locale {
  return Boolean(value && supported.includes(value as Locale));
}

function initialLocale(): Locale {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem('accord.locale');
  } catch {
    // Storage can be unavailable in hardened browser modes.
  }
  if (isLocale(stored)) return stored;
  for (const candidate of navigator.languages ?? [navigator.language]) {
    const base = candidate.split('-')[0];
    if (isLocale(base)) return base;
  }
  return 'en';
}

type I18nValue = {
  locale: Locale;
  dir: 'ltr' | 'rtl';
  setLocale: (locale: Locale) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
    setFormatLocale(locale);
  }, [locale, dir]);

  const value = useMemo<I18nValue>(() => {
    const t = (key: string, vars?: Record<string, string | number>) => {
      let text = dictionaries[locale][key] ?? dictionaries.en[key] ?? key;
      if (vars) {
        for (const [name, replacement] of Object.entries(vars)) {
          text = text.replaceAll(`{${name}}`, String(replacement));
        }
      }
      return text;
    };
    return {
      locale,
      dir,
      setLocale: (next) => {
        if (!isLocale(next)) return;
        try {
          localStorage.setItem('accord.locale', next);
        } catch {
          // Ignore storage failures; the in-memory locale still applies.
        }
        setLocaleState(next);
      },
      t,
    };
  }, [locale, dir]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}
