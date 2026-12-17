import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsString, ValidateIf, Max, MaxLength, Min, MinLength } from 'class-validator';

// Like @IsOptional, but only for a missing field: null would reach a NOT NULL column
const IsOmittable = () => ValidateIf((_object, value) => value !== undefined);

export class UpdateMeDto {
  @ApiProperty({ example: 'New Name', required: false })
  @IsOmittable()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiProperty({ example: 27, required: false, minimum: 1, maximum: 28, description: 'Day when the month starts (payday). 1 = calendar months' })
  @IsOmittable()
  // enableImplicitConversion would turn "27" into 27: only real integers are accepted
  @Transform(({ obj, key }) => obj[key])
  @IsInt()
  @Min(1)
  @Max(28)
  monthStartDay?: number;
}
