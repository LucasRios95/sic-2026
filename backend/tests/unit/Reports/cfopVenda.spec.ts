import { describe, expect, it } from 'vitest';

import { CFOP_VENDA_REGEX } from '@modules/Reports/useCases/GetReport/GetReportUseCase';

const ehVenda = (cfop: string): boolean => new RegExp(CFOP_VENDA_REGEX).test(cfop);

describe('CFOP_VENDA_REGEX (relatório de vendas por produto)', () => {
  it.each([
    '5101', '5102', '5103', '5104', '5105', '5106', '5109', '5110', '5116', '5117', '5123',
    '6101', '6102', '6107', '6108', '6116', '6403', '6404',
    '5401', '5403', '5405', '5651', '5656', '5667',
    '7101', '7102', '7127', '7651',
  ])('%s é venda', (cfop) => {
    expect(ehVenda(cfop)).toBe(true);
  });

  it.each([
    '5124', '5125', // industrialização para terceiros
    '5152', '6152', '5409', // transferência
    '5201', '5202', '5411', '6202', // devolução de compra
    '5901', '5910', '5911', '5915', '5922', '5949', '6949', // remessas, bonificação, simples faturamento
    '1102', '2102', // entradas
    '51020', '510', // tamanho inválido
  ])('%s não é venda', (cfop) => {
    expect(ehVenda(cfop)).toBe(false);
  });
});
