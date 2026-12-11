package dev.fathom.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import dev.fathom.entity.WebhookEntity;
import org.apache.ibatis.annotations.Mapper;

@Mapper
public interface WebhookMapper extends BaseMapper<WebhookEntity> {
}
