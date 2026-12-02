import { Router } from 'express';

import { GetReportController } from '@modules/Reports/useCases/GetReport/GetReportController';
import { REPORT_TYPES } from '@modules/Reports/useCases/GetReport/GetReportUseCase';
import { requireAuth } from '@shared/infra/http/middlewares/requireAuth';
import { requirePermission } from '@shared/infra/http/middlewares/requirePermission';
import { tenantContext } from '@shared/infra/http/middlewares/tenantContext';
import { validate } from '@shared/infra/http/middlewares/validate';

import { reportQuerySchema } from '../validators/reportValidators';

export const reportsRoutes = Router();

const controller = new GetReportController();

reportsRoutes.use(requireAuth, tenantContext({ required: true }));

for (const type of REPORT_TYPES) {
  reportsRoutes.get(
    `/${type}`,
    requirePermission(
      'nfe.read',
      'entrada.manifest',
      'entrada.escriturar',
      'fin.receivable.read',
      'fin.payable.read',
      'admin.full',
    ),
    validate({ query: reportQuerySchema }),
    (req, res) => controller.handle(type, req, res),
  );
}
