(function(global){
  'use strict';

  global.AutoCorConfig = Object.freeze({
    apiUrl: 'https://evblnxgeyelatdmloydl.supabase.co/functions/v1/interno-api',
    // Lectura de documentos con IA, directo desde Supabase (sin pasar por Apps Script).
    iaUrl: 'https://evblnxgeyelatdmloydl.supabase.co/functions/v1/interno-ia'
  });
})(window);
