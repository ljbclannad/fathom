package dev.fathom.typehandler;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import org.apache.ibatis.type.MappedTypes;

import java.util.LinkedHashMap;
import java.util.Map;

@MappedTypes(Map.class)
public class JsonbMapTypeHandler extends AbstractJsonbTypeHandler<Map<String, Object>> {

    private static final TypeReference<LinkedHashMap<String, Object>> MAP_TYPE = new TypeReference<>() {};

    @Override
    protected String defaultJson() {
        return "{}";
    }

    @Override
    protected Map<String, Object> parseJson(String json) throws JsonProcessingException {
        return OBJECT_MAPPER.readValue(json, MAP_TYPE);
    }
}
