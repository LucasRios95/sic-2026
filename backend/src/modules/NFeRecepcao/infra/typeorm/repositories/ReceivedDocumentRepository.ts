import { Brackets, In, Repository, SelectQueryBuilder } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import { appDataSource } from '@shared/infra/typeorm/data-source';

import {
  IReceivedDocumentRepository,
  ListReceivedDocumentsFilter,
  UpsertReceivedDocumentData,
} from '../../../repositories/IReceivedDocumentRepository';
import { TipoDFe } from '../../../domain/nfe-recepcao-enums';
import { tiposDaCategoria } from '../../../domain/valoresDocumento';
import { ReceivedDocument } from '../entities/ReceivedDocument';

export class ReceivedDocumentRepository implements IReceivedDocumentRepository {
  private readonly repo: Repository<ReceivedDocument>;

  constructor() {
    this.repo = appDataSource.getRepository(ReceivedDocument);
  }

  async upsertByChave(data: UpsertReceivedDocumentData): Promise<ReceivedDocument> {
    if (data.chaveAcesso) {
      const existing = await this.repo.findOne({
        where: { companyId: data.companyId, chaveAcesso: data.chaveAcesso },
      });
      if (existing) {
        // Atualiza apenas os campos que podem ter mudado (NSU avança, resumo enriquecido).
        await this.repo.update(
          { id: existing.id },
          {
            tipo: data.tipo ?? existing.tipo,
            numero: data.numero ?? existing.numero,
            serie: data.serie ?? existing.serie,
            emitenteCnpj: data.emitenteCnpj ?? existing.emitenteCnpj,
            emitenteNome: data.emitenteNome ?? existing.emitenteNome,
            emitenteUf: data.emitenteUf ?? existing.emitenteUf,
            dhEmissao: data.dhEmissao ?? existing.dhEmissao,
            valorTotal: data.valorTotal ?? existing.valorTotal,
            nsu: data.nsu ?? existing.nsu,
            resumoXml: data.resumoXml ?? existing.resumoXml,
            xmlCompleto: data.xmlCompleto ?? existing.xmlCompleto,
            origemCaptura: data.origemCaptura ?? existing.origemCaptura,
          },
        );
        return (await this.repo.findOne({ where: { id: existing.id } }))!;
      }
    }
    const created = this.repo.create(data);
    return this.repo.save(created);
  }

  async findById(companyId: string, id: string): Promise<ReceivedDocument | null> {
    return this.repo.findOne({ where: { id, companyId } });
  }

  async findByChave(companyId: string, chaveAcesso: string): Promise<ReceivedDocument | null> {
    return this.repo.findOne({ where: { companyId, chaveAcesso } });
  }

  async list(filter: ListReceivedDocumentsFilter): Promise<{
    items: ReceivedDocument[];
    total: number;
  }> {
    const { limit = 50, offset = 0 } = filter;
    const [items, total] = await this.filtrado(filter, true)
      .orderBy('d.dh_emissao', 'DESC')
      .addOrderBy('d.id', 'DESC')
      .take(limit)
      .skip(offset)
      .getManyAndCount();
    return { items, total };
  }

  async contarPorTipo(
    filter: ListReceivedDocumentsFilter,
  ): Promise<Array<{ tipo: TipoDFe; total: number }>> {
    const rows = await this.filtrado(filter, false)
      .select('d.tipo', 'tipo')
      .addSelect('COUNT(*)::int', 'total')
      .groupBy('d.tipo')
      .getRawMany<{ tipo: TipoDFe; total: number }>();
    return rows.map((row) => ({ tipo: row.tipo, total: Number(row.total) }));
  }

  async findManyByIds(companyId: string, ids: string[]): Promise<ReceivedDocument[]> {
    if (ids.length === 0) return [];
    return this.repo.find({ where: { companyId, id: In(ids) }, order: { dhEmissao: 'DESC' } });
  }

  /** Filtro comum da listagem e da contagem; a contagem ignora a categoria (vira as abas). */
  private filtrado(
    filter: ListReceivedDocumentsFilter,
    comCategoria: boolean,
  ): SelectQueryBuilder<ReceivedDocument> {
    const { companyId, status, emitenteCnpj, from, to, categoria, search } = filter;
    const qb = this.repo.createQueryBuilder('d').where('d.company_id = :companyId', { companyId });
    if (status) qb.andWhere('d.status = :status', { status });
    if (emitenteCnpj) qb.andWhere('d.emitente_cnpj = :emitenteCnpj', { emitenteCnpj });
    if (from) qb.andWhere('d.dh_emissao >= :from', { from });
    if (to) qb.andWhere('d.dh_emissao <= :to', { to });
    if (comCategoria && categoria) {
      qb.andWhere('d.tipo IN (:...tipos)', { tipos: tiposDaCategoria(categoria) });
    }
    const termo = search?.trim();
    if (termo) {
      const digitos = termo.replace(/\D/g, '');
      qb.andWhere(
        new Brackets((w) => {
          w.where('d.emitente_nome ILIKE :texto', { texto: `%${termo}%` });
          if (digitos) {
            w.orWhere('d.emitente_cnpj LIKE :digitos', { digitos: `%${digitos}%` })
              .orWhere('d.chave_acesso LIKE :digitos')
              .orWhere("ltrim(d.numero, '0') = :numero", {
                numero: digitos.replace(/^0+(?=\d)/, ''),
              });
          }
        }),
      );
    }
    return qb;
  }

  async setXmlCompleto(id: string, xml: string): Promise<void> {
    await this.repo.update({ id }, { xmlCompleto: xml });
  }

  async update(id: string, patch: Partial<ReceivedDocument>): Promise<ReceivedDocument> {
    await this.repo.update({ id }, patch as QueryDeepPartialEntity<ReceivedDocument>);
    const found = await this.repo.findOne({ where: { id } });
    if (!found) throw new Error(`ReceivedDocument ${id} desapareceu`);
    return found;
  }
}
