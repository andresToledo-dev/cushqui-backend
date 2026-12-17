import { ValidationPipe } from '@nestjs/common';
import { UpdateMeDto } from './update-me.dto';

describe('UpdateMeDto', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
  const validate = (value: object) => pipe.transform(value, { type: 'body', metatype: UpdateMeDto });

  it.each([[{ monthStartDay: 1 }], [{ monthStartDay: 28 }], [{ name: 'Andres' }], [{ name: 'Andres', monthStartDay: 27 }]])('should accept %j', async (body) => {
    await expect(validate(body)).resolves.toEqual(body);
  });

  it.each([[0], [29], ['27'], [2.5], [null], [true]])('should reject monthStartDay %j', async (monthStartDay) => {
    await expect(validate({ monthStartDay })).rejects.toMatchObject({ status: 400 });
  });

  it.each([[''], [null]])('should reject the name %j', async (name) => {
    await expect(validate({ name })).rejects.toMatchObject({ status: 400 });
  });
});
