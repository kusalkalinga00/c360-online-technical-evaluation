import 'reflect-metadata';
import { bootstrapService } from '../../shared/bootstrap';
import { IdentityFleetModule } from './identity-fleet.module';

bootstrapService(IdentityFleetModule, 3001, 'Identity & Fleet API');
