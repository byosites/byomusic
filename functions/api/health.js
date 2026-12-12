import {json} from '../_lib/auth.js';
export function onRequest(){return json({ok:true,service:'BYOMUSIC API',version:'1.0.0'});}