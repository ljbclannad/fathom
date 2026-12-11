package dev.fathom.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import dev.fathom.entity.ItemEntity;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface ItemMapper extends BaseMapper<ItemEntity> {
}
