import { ApiProperty } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';
import { UserRole } from '@prisma/client';

export class UserResponseDto {
  @ApiProperty({ example: 'uuid' })
  id: string;

  @ApiProperty({ example: 'user@example.com' })
  email: string;

  @ApiProperty({ example: 'Andres' })
  name: string;

  @ApiProperty({ enum: UserRole, example: UserRole.USER, description: 'ADMIN can manage invitations' })
  role: UserRole;

  @ApiProperty({
    example: 27,
    minimum: 1,
    maximum: 28,
    description: 'Day when the month of the user starts (payday). 1 = calendar months. Default of groupBy=month in /statistics/overview',
  })
  monthStartDay: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt: Date;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt: Date;

  @Exclude()
  passwordHash: string;

  constructor(partial: Partial<UserResponseDto>) {
    Object.assign(this, partial);
  }
}