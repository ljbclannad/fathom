package dev.fathom.typehandler;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class JsonbObjectListTypeHandler extends AbstractJsonbTypeHandler<List<Map<String, Object>>> {

    private static final TypeReference<ArrayList<Map<String, Object>>> LIST_TYPE = new TypeReference<>() {};

    @Override
    protected String defaultJson() {
        return "[]";
    }

    @Override
    protected List<Map<String, Object>> parseJson(String json) throws JsonProcessingException {
        return OBJECT_MAPPER.readValue(json, LIST_TYPE);
    }
}
