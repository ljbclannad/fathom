package dev.fathom.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import dev.fathom.entity.ItemEntity;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface ItemMapper extends BaseMapper<ItemEntity> {

    @Delete("""
            DELETE FROM items i
            WHERE COALESCE(i.published_at, i.fetched_at) < NOW() - make_interval(days => #{olderThanDays})
              AND EXISTS (
                  SELECT 1
                  FROM item_analyses ia
                  WHERE ia.item_id = i.id
                    AND LOWER(ia.verdict) = 'skip'
              )
              AND NOT EXISTS (
                  SELECT 1
                  FROM user_notes un
                  WHERE un.item_id = i.id
                    AND (un.is_bookmarked = TRUE OR COALESCE(TRIM(un.note_markdown), '') <> '')
              )
            """)
    int deleteOldSkipNoiseItems(@Param("olderThanDays") int olderThanDays);
}
