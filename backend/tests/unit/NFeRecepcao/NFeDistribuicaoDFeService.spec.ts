import { gzipSync } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import { AmbienteSefaz } from '@modules/Companies/infra/typeorm/entities/Company';
import { SefazSoapClient } from '@modules/NFe/infra/sefaz/SefazSoapClient';
import { NFeDistribuicaoDFeService } from '@modules/NFeRecepcao/infra/sefaz/NFeDistribuicaoDFeService';

const gz = (xml: string) => gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

function makeService(responseXml: string) {
  const call = vi.fn(async () => ({ responseXml }));
  const service = new NFeDistribuicaoDFeService({ call } as unknown as SefazSoapClient);
  return { service, call };
}

const consulta = {
  companyId: 'c1',
  ambiente: AmbienteSefaz.PRODUCAO,
  ufEmitente: 'MG',
  cnpjEmpresa: '11.222.333/0001-81',
  ultNSU: '42',
  certificateVaultRef: 'cert-1',
};

describe('NFeDistribuicaoDFeService', () => {
  it('monta o distDFeInt com cUFAutor da UF da empresa e o NSU com 15 dígitos', async () => {
    const { service, call } = makeService(
      '<soap:Envelope><soap:Body><retDistDFeInt><cStat>137</cStat><xMotivo>Nenhum documento</xMotivo><ultNSU>000000000000042</ultNSU><maxNSU>000000000000042</maxNSU></retDistDFeInt></soap:Body></soap:Envelope>',
    );

    await service.consultarPorNSU(consulta);

    const body = (call.mock.calls[0] as unknown as [{ bodyXml: string }])[0].bodyXml;
    expect(body).toContain('<tpAmb>1</tpAmb>');
    expect(body).toContain('<cUFAutor>31</cUFAutor>');
    expect(body).toContain('<CNPJ>11222333000181</CNPJ>');
    expect(body).toContain('<ultNSU>000000000000042</ultNSU>');
  });

  it('lê ultNSU/maxNSU e descompacta os docZip com o nome do schema', async () => {
    const { service } = makeService(
      [
        '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>',
        '<nfeDistDFeInteresseResponse><nfeDistDFeInteresseResult>',
        '<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">',
        '<tpAmb>1</tpAmb><cStat>138</cStat><xMotivo>Documento(s) localizado(s)</xMotivo>',
        '<ultNSU>000000000000044</ultNSU><maxNSU>000000000000090</maxNSU><loteDistDFeInt>',
        `<docZip NSU="000000000000043" schema="resNFe_v1.01.xsd">${gz('<resNFe/>')}</docZip>`,
        `<docZip NSU="000000000000044" schema="procNFe_v4.00.xsd">${gz('<nfeProc/>')}</docZip>`,
        '</loteDistDFeInt></retDistDFeInt>',
        '</nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>',
      ].join(''),
    );

    const r = await service.consultarPorNSU(consulta);

    expect(r.cStat).toBe('138');
    expect(r.ultNSU).toBe('000000000000044');
    expect(r.maxNSU).toBe('000000000000090');
    expect(r.documentos).toEqual([
      { nsu: '000000000000043', schema: 'resNFe', xml: '<resNFe/>' },
      { nsu: '000000000000044', schema: 'procNFe', xml: '<nfeProc/>' },
    ]);
  });

  it('resposta sem retDistDFeInt é erro, não "zero documentos"', async () => {
    const { service } = makeService(
      '<soap:Envelope><soap:Body><soap:Fault><soap:Reason><soap:Text>Server was unable to process request</soap:Text></soap:Reason></soap:Fault></soap:Body></soap:Envelope>',
    );
    await expect(service.consultarPorNSU(consulta)).rejects.toThrow(/unable to process/);
  });

  it('UF inválida não chama a SEFAZ', async () => {
    const { service, call } = makeService('');
    await expect(service.consultarPorNSU({ ...consulta, ufEmitente: '' })).rejects.toThrow(/UF/);
    expect(call).not.toHaveBeenCalled();
  });
});
