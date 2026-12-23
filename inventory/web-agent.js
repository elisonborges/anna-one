// Explicit collection only; no fingerprinting, network scans or automatic transmission.
export function collectBrowserSummary(nav=globalThis.navigator,display=globalThis.screen){
 return {source:'browser',observedAt:new Date().toISOString(),platformHint:nav.userAgentData?.platform??nav.platform??null,logicalProcessorsHint:nav.hardwareConcurrency??null,memoryGiBApprox:nav.deviceMemory??null,screenWidth:display?.width??null,screenHeight:display?.height??null,limitations:['Dados aproximados e sujeitos às restrições do navegador.','Não identifica patrimônio, número de série ou softwares instalados.']};
}
