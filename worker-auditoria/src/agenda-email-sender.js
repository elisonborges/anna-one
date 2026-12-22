// Agenda-only sender. Never alter identity/Portal invitation configuration.
export function agendaEmailSender(env){
 const configured=env.AGENDA_RESEND_FROM_EMAIL!==undefined;
 const raw=configured?env.AGENDA_RESEND_FROM_EMAIL:env.RESEND_FROM_EMAIL;
 const address=typeof raw==="string"?raw.trim():"";
 if(!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(address))return null;
 return configured?"AnnA Agenda <"+address+">":address;
}
