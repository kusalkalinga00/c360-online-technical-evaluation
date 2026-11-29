import { INestApplication, Type, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

export async function bootstrapService(
  module: Type<unknown>,
  defaultPort: number,
  serviceName: string,
): Promise<INestApplication> {
  const app = await NestFactory.create(module);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();

  const port = Number(process.env.PORT) || defaultPort;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`${serviceName} listening on port ${port}`);
  return app;
}
