import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import { UpdateMeDto } from './dto/update-me.dto';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findById(id: string): Promise<UserResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return new UserResponseDto(user);
  }

  async update(id: string, dto: UpdateMeDto): Promise<UserResponseDto> {
    const user = await this.prisma.user.update({
      where: { id },
      data: { name: dto.name, monthStartDay: dto.monthStartDay },
    });

    return new UserResponseDto(user);
  }
}