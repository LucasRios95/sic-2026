/**
 * NFS-e no leiaute nacional (ADN), reduzida ao que a recepção lê. A estrutura segue a
 * nota autorizada pelo Sistema Nacional: <NFSe><infNFSe Id="NFS{50}">…<DPS><infDPS>.
 */
export function makeNfseNacionalXml(input: {
  prestador: string;
  tomador: string;
  numero?: string;
  chave?: string;
}): string {
  const chave = input.chave ?? `3550308${input.prestador.padStart(14, '0')}${'0'.repeat(29)}`.slice(0, 50);
  return [
    '<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">',
    `<infNFSe Id="NFS${chave}">`,
    '<xLocEmi>São Paulo</xLocEmi>',
    `<nNFSe>${input.numero ?? '123'}</nNFSe>`,
    '<dhProc>2026-11-10T14:30:00-03:00</dhProc>',
    '<emit>',
    `<CNPJ>${input.prestador}</CNPJ>`,
    '<xNome>PRESTADOR DE SERVICOS LTDA</xNome>',
    '<enderNac><xLgr>Rua A</xLgr><nro>1</nro><xBairro>Centro</xBairro><cMun>3550308</cMun><UF>SP</UF><CEP>01000000</CEP></enderNac>',
    '</emit>',
    '<valores><vBC>1500.00</vBC><vISSQN>75.00</vISSQN><vLiq>1425.00</vLiq></valores>',
    '<DPS versao="1.00"><infDPS Id="DPS355030810000000000000000000000000000000001">',
    '<tpAmb>2</tpAmb><dhEmi>2026-11-10T14:00:00-03:00</dhEmi><serie>900</serie><nDPS>1</nDPS>',
    '<dCompet>2026-11-10</dCompet><tpEmit>1</tpEmit>',
    `<prest><CNPJ>${input.prestador}</CNPJ><regTrib><opSimpNac>1</opSimpNac></regTrib></prest>`,
    `<toma><CNPJ>${input.tomador}</CNPJ><xNome>TOMADOR</xNome></toma>`,
    '<serv><cServ><cTribNac>010101</cTribNac><xDescServ>Consultoria</xDescServ></cServ></serv>',
    '<valores><vServPrest><vServ>1500.00</vServ></vServPrest></valores>',
    '</infDPS></DPS>',
    '</infNFSe>',
    '</NFSe>',
  ].join('');
}
