import { Request, Response } from 'express';
import { container } from 'tsyringe';

import {
  type Arquivo,
  ArquivosRecebidosUseCase,
  type ConteudoLote,
} from './ArquivosRecebidosUseCase';

function enviar(response: Response, arquivo: Arquivo, inline = false): Response {
  response.setHeader('Content-Type', arquivo.tipoConteudo);
  response.setHeader(
    'Content-Disposition',
    `${inline ? 'inline' : 'attachment'}; filename="${arquivo.nome}"`,
  );
  response.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  return response.send(arquivo.conteudo);
}

export class ArquivosRecebidosController {
  async xml(request: Request, response: Response): Promise<Response> {
    const useCase = container.resolve(ArquivosRecebidosUseCase);
    return enviar(response, await useCase.xml(request.companyId!, String(request.params.id)));
  }

  async pdf(request: Request, response: Response): Promise<Response> {
    const useCase = container.resolve(ArquivosRecebidosUseCase);
    return enviar(response, await useCase.pdf(request.companyId!, String(request.params.id)), true);
  }

  async lote(request: Request, response: Response): Promise<Response> {
    const useCase = container.resolve(ArquivosRecebidosUseCase);
    const body = request.body as { ids: string[]; conteudo: ConteudoLote };
    return enviar(response, await useCase.lote(request.companyId!, body.ids, body.conteudo));
  }
}
