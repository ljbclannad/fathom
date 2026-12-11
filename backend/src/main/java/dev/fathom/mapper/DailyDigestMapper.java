package dev.fathom.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import dev.fathom.entity.DailyDigestEntity;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface DailyDigestMapper extends BaseMapper<DailyDigestEntity> {
}
