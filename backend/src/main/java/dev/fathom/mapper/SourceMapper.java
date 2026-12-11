package dev.fathom.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import dev.fathom.entity.SourceEntity;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface SourceMapper extends BaseMapper<SourceEntity> {
}
