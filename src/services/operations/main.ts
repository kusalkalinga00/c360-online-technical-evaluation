import 'reflect-metadata';
import { bootstrapService } from '../../shared/bootstrap';
import { OperationsModule } from './operations.module';

bootstrapService(OperationsModule, 3003, 'Fleet Operations API');
