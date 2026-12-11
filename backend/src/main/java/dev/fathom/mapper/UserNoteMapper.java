package dev.fathom.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import dev.fathom.entity.UserNoteEntity;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface UserNoteMapper extends BaseMapper<UserNoteEntity> {
}
